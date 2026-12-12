import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type postgres from 'postgres'
import { ANALYZER_VERSION, analyze } from '../src/lib/analyzer'
import { createAlg, findAlg, reanalyze } from '../src/lib/server/algs'
import { AnalysisPending, RETRY_AFTER_SECONDS, awaitCurrentAnalysis, reanalyzeStale } from '../src/lib/server/reanalysis'
import { updatingResponse } from '../src/lib/server/updating'
import { updating } from '../src/copy'
import { connect } from '../src/lib/server/pg'
import { SET_ID } from '../src/lib/analyzer/sets'
import { isPageId } from '../src/lib/page-ids'
import { setCaseIds } from '../src/lib/server/case-ids'
import { seedListedCases, testCases, useTestCaseIds } from './case-registry'
import { createTestDb, type TestDb } from './test-db'

useTestCaseIds()

/** A stand-in for the SQL client that answers each "is anything stale" query from a script. */
function fakeSql (answers: boolean[]): { sql: postgres.Sql, calls: () => number } {
  let n = 0
  const sql = (async () => {
    const stale = answers[Math.min(n, answers.length - 1)] ?? false
    n++
    return [{ stale }]
  }) as unknown as postgres.Sql
  return { sql, calls: () => n }
}

describe('waiting for analysis to be current', () => {
  it('returns at once when nothing is stale', async () => {
    const { sql, calls } = fakeSql([false])
    await awaitCurrentAnalysis(sql, { pollMs: 5 })
    expect(calls()).toBe(1)
  })

  it('waits while a reanalysis works, then goes on', async () => {
    const { sql, calls } = fakeSql([true, true, true, false])
    await awaitCurrentAnalysis(sql, { limitMs: 5000, pollMs: 5 })
    expect(calls()).toBe(4)
  })

  it('still waits out a limit shorter than one poll', async () => {
    const { sql, calls } = fakeSql([true, true, true, true, true, true, true, true, true, true, true, true, true, false])
    // Nothing becomes current within 30 ms, but it must look again at the end of the wait, not give up at once.
    const started = Date.now()
    await expect(awaitCurrentAnalysis(sql, { limitMs: 30, pollMs: 1000 })).rejects.toBeInstanceOf(AnalysisPending)
    expect(Date.now() - started).toBeGreaterThanOrEqual(25)
    expect(calls()).toBe(2)
  })

  it('gives up with AnalysisPending after the limit', async () => {
    const { sql } = fakeSql([true])
    const started = Date.now()
    await expect(awaitCurrentAnalysis(sql, { limitMs: 60, pollMs: 10 })).rejects.toBeInstanceOf(AnalysisPending)
    expect(Date.now() - started).toBeLessThan(2000)
  })
})

describe('the 503 for a request that waited too long', () => {
  it('has the status, Retry-After and the wording from copy.ts', async () => {
    const res = updatingResponse()
    expect(res.status).toBe(503)
    expect(res.headers.get('Retry-After')).toBe(String(RETRY_AFTER_SECONDS))
    expect(await res.text()).toContain(updating.message)
  })
})

// The lock and the batched writes need Postgres: these run only when
// SEARCH_TEST_DATABASE_URL names a database (see ./test-db).
const url = process.env.SEARCH_TEST_DATABASE_URL

describe.skipIf(url === undefined)('reanalyzing stale algs', () => {
  let db: TestDb
  let sql: postgres.Sql<{ bigint: number }>
  // The suite's own connection is one, and a reanalysis holds it, so readers get theirs.
  let reader: postgres.Sql<{ bigint: number }>
  const TEXTS = ["R U R' U'", "R U R' U R U2 R'", "F R U R' U' F'"]

  const makeStale = async (): Promise<void> => {
    await sql`update algs set analyzer_version = ${ANALYZER_VERSION - 1}, analysis = jsonb_set(analysis, '{sets}', '[]'::jsonb)`
  }
  const versions = async (): Promise<number[]> => (await sql<Array<{ v: number }>>`select analyzer_version as v from algs order by id`).map((r) => r.v)

  beforeAll(async () => {
    db = await createTestDb(url as string, 'reanalysis')
    await seedListedCases(db.sql)
    sql = db.sql
    reader = connect(url as string, { max: 1, searchPath: `${db.schema},public` })
    for (const t of TEXTS) {
      const r = await analyze(t)
      if (!r.ok) throw new Error(r.error)
      await createAlg(sql, r.analysis, { ipHash: null, prefixHash: null })
    }
  })
  afterAll(async () => { await reader?.end(); await db?.drop() })

  const setsOf = async (): Promise<string[]> => (await sql<Array<{ s: string }>>`select (analysis->'sets')::text as s from algs order by id`).map((r) => r.s)

  it('brings stale analysis current, rewriting it, in more than one batch', async () => {
    const before = await setsOf()
    expect(before.some((s) => s !== '[]')).toBe(true)
    await makeStale()
    expect(await versions()).toEqual(TEXTS.map(() => ANALYZER_VERSION - 1))
    expect(await setsOf()).toEqual(TEXTS.map(() => '[]'))
    const { count } = await reanalyzeStale(sql, { batchSize: 2 }) // 3 algs: a batch of 2, then 1
    expect(count).toBe(TEXTS.length)
    expect(await versions()).toEqual(TEXTS.map(() => ANALYZER_VERSION))
    expect(await setsOf()).toEqual(before)
    expect((await reanalyzeStale(sql)).count).toBe(0)
    expect((await reanalyzeStale(sql, { all: true, batchSize: 1 })).count).toBe(TEXTS.length)
  })

  it('shows an alg newer than the code by fresh analysis, without writing it back', async () => {
    const [row] = await sql<Array<{ canonical: string }>>`select canonical from algs order by id limit 1`
    const canonical = row?.canonical ?? ''
    await sql`update algs set analyzer_version = ${ANALYZER_VERSION + 1}, analysis = jsonb_set(analysis, '{stm}', '999') where canonical = ${canonical}`
    const found = await findAlg(sql, canonical)
    expect(found?.analysis.stm).not.toBe(999)
    expect(found?.analyzer_version).toBe(ANALYZER_VERSION)
    const [stored] = await sql<Array<{ v: number, stm: number }>>`select analyzer_version as v, (analysis->>'stm')::int as stm from algs where canonical = ${canonical}`
    expect(stored).toEqual({ v: ANALYZER_VERSION + 1, stm: 999 })
    // Readers of many algs treat it as stale too, and a reanalysis brings it back.
    await expect(awaitCurrentAnalysis(reader, { limitMs: 60, pollMs: 10 })).rejects.toBeInstanceOf(AnalysisPending)
    await reanalyzeStale(sql)
    expect(await versions()).toEqual(TEXTS.map(() => ANALYZER_VERSION))
  })

  it('goes on until nothing is stale, picking up a row that turns stale mid-run', async () => {
    await makeStale()
    let added = false
    let extra = 0
    try {
      const { count } = await reanalyzeStale(sql, {
        batchSize: 2,
        // As a draining old revision would: save an alg with the old version after the first read.
        afterBatch: async () => {
          if (added) return
          added = true
          const r = await analyze("R' U' F' U F R")
          if (!r.ok) throw new Error(r.error)
          const a = await createAlg(reader, r.analysis, { ipHash: null, prefixHash: null })
          extra = a.alg.id
          await reader`update algs set analyzer_version = ${ANALYZER_VERSION - 1} where id = ${a.alg.id}`
        }
      })
      expect(count).toBe(TEXTS.length + 1)
      expect(await versions()).toEqual(Array.from({ length: TEXTS.length + 1 }, () => ANALYZER_VERSION))
      await awaitCurrentAnalysis(reader, { limitMs: 100, pollMs: 20 })
    } finally {
      if (extra !== 0) {
        await sql`delete from revisions where alg_id = ${extra}`
        await sql`delete from algs where id = ${extra}`
      }
      await reanalyzeStale(sql)
    }
  })

  it('gives up with an error, and frees the lock, when something keeps making rows stale', async () => {
    await makeStale()
    try {
      await expect(reanalyzeStale(sql, {
        maxPasses: 3,
        afterBatch: async () => { await reader`update algs set analyzer_version = ${ANALYZER_VERSION - 1} where id = (select min(id) from algs)` }
      })).rejects.toThrow(/still on another analyzer version after 3 passes/)
      // The lock is free: a try-lock from another connection takes it.
      const [row] = await reader<Array<{ got: boolean }>>`select pg_try_advisory_lock(hashtextextended('algopedia-reanalysis', 0)) as got`
      expect(row?.got).toBe(true)
      await reader`select pg_advisory_unlock(hashtextextended('algopedia-reanalysis', 0))`
      expect((await reanalyzeStale(sql)).count).toBeGreaterThan(0)
    } finally {
      await reanalyzeStale(sql)
    }
  })

  it('gives the case ids it stores as it reanalyzes, and creates the row of an F2L case it is the first to find', async () => {
    await reanalyzeStale(sql, { all: true }) // whatever an earlier test left
    const f2l = await sql<Array<{ case_id: string }>>`select s->>'caseId' as case_id from algs a, jsonb_array_elements(a.analysis->'sets') s where s->>'id' = ${SET_ID.F2L} order by a.id limit 1`
    const [before] = f2l
    expect(before?.case_id).toBeDefined()
    // The case is new to the site again: no row, and the alg's analysis stale and without it.
    await sql`delete from case_pages where case_id = ${before?.case_id ?? ''}`
    await sql`delete from pages where id = ${before?.case_id ?? ''}`
    setCaseIds(testCases())
    await makeStale()
    await reanalyzeStale(sql)
    const [after] = await sql<Array<{ case_id: string }>>`select s->>'caseId' as case_id from algs a, jsonb_array_elements(a.analysis->'sets') s where s->>'id' = ${SET_ID.F2L} order by a.id limit 1`
    expect(isPageId(after?.case_id ?? '')).toBe(true)
    // The row is there, under the id the analysis stores, and every id the analyses store is a case of its set.
    expect(await sql`select 1 from case_pages where set_id = ${SET_ID.F2L} and case_id = ${after?.case_id ?? ''}`).toHaveLength(1)
    expect(await sql`
      select 1 from algs a, jsonb_array_elements(a.analysis->'sets') s
      where not exists (select 1 from case_pages c where c.set_id = s->>'id' and c.case_id = s->>'caseId')`).toHaveLength(0)
    expect(await versions()).toEqual(TEXTS.map(() => ANALYZER_VERSION))
  })

  it('refuses a batch size that is not a whole number of at least 1', async () => {
    for (const batchSize of [0, -1, 1.5, Number.NaN]) await expect(reanalyzeStale(sql, { batchSize })).rejects.toThrow(/batch size/)
  })

  it('does not write an older analysis over a newer one', async () => {
    const [row] = await sql<Array<{ id: number, canonical: string }>>`select id, canonical from algs order by id limit 1`
    const canonical = row?.canonical ?? ''
    await sql`update algs set analyzer_version = ${ANALYZER_VERSION} where canonical = ${canonical}`
    // A stale copy of the row, read before the reanalysis, as a slower older request would hold it.
    const [current] = await sql<Array<{ id: number, page_id: string, canonical: string, created_at: Date, analysis: never, analyzer_version: number }>>`select id, page_id, canonical, created_at, analysis, analyzer_version from algs where canonical = ${canonical}`
    if (current === undefined) throw new Error('no row')
    await sql`update algs set analysis = jsonb_set(analysis, '{stm}', '777'), analyzer_version = ${ANALYZER_VERSION} where id = ${current.id}`
    const result = await reanalyze(sql, { ...current, analyzer_version: ANALYZER_VERSION - 1 })
    expect(result.analyzer_version).toBe(ANALYZER_VERSION)
    expect(result.analysis.stm).not.toBe(777) // the fresh analysis it computed
    const [stored] = await sql<Array<{ stm: number }>>`select (analysis->>'stm')::int as stm from algs where id = ${current.id}`
    expect(stored?.stm).toBe(777) // but the row, already current, was left alone
    await reanalyzeStale(sql, { all: true })
  })

  it('lets only one reanalysis run at a time, and readers wait for it', async () => {
    await makeStale()
    // Hold the lock on another connection, as a running reanalysis would.
    const holder = await db.admin.reserve()
    await holder`select pg_advisory_lock(hashtextextended('algopedia-reanalysis', 0))`
    let finished = false
    const second = reanalyzeStale(sql).then((r) => { finished = true; return r })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(finished).toBe(false)
    // While stale and the lock is held, a reader waits, then gives up with 503 material.
    await expect(awaitCurrentAnalysis(reader, { limitMs: 100, pollMs: 20 })).rejects.toBeInstanceOf(AnalysisPending)
    await holder`select pg_advisory_unlock(hashtextextended('algopedia-reanalysis', 0))`
    holder.release()
    expect((await second).count).toBe(TEXTS.length)
    await awaitCurrentAnalysis(reader, { limitMs: 100, pollMs: 20 })
    expect(await versions()).toEqual(TEXTS.map(() => ANALYZER_VERSION))
  })

  it('a reader that waited sees the finished reanalysis', async () => {
    await makeStale()
    const waiting = awaitCurrentAnalysis(reader, { limitMs: 5000, pollMs: 20 })
    await new Promise((resolve) => setTimeout(resolve, 60))
    await reanalyzeStale(sql)
    await waiting
    expect(await versions()).toEqual(TEXTS.map(() => ANALYZER_VERSION))
  })
})
