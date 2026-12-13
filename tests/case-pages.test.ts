// Case addresses and the checks on saves, against Postgres. Like the search tests,
// these run only when SEARCH_TEST_DATABASE_URL names a database to build a
// throwaway schema in, which is dropped afterwards.
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { latestCaseRevision, findCasePage, saveCaseRevision, type SaveCaseResult } from '../src/lib/server/case-pages'
import { findCase, replayAddresses, setCaseAddresses } from '../src/lib/server/case-addresses'
import { SET_ID } from '../src/lib/analyzer/sets'
import { findSet } from '../src/lib/server/cases'
import { findSetPage, latestSetRevision, saveSetRevision, type SaveSetResult } from '../src/lib/server/set-pages'
import { connect } from '../src/lib/server/pg'
import { listedCases } from '../src/lib/server/case-ids'
import { seedListedCases, useTestCaseIds } from './case-registry'
import { createTestDb, seedSetsPuzzle, type TestDb } from './test-db'

useTestCaseIds()

const url = process.env.SEARCH_TEST_DATABASE_URL
const NOBODY = { ipHash: null, prefixHash: null }
const [A = '', B = '', C = ''] = (listedCases(SET_ID.OLL) ?? []).map((c) => c.id)
const OLL = findSet(SET_ID.OLL)
if (OLL === undefined) throw new Error('No OLL set.')

describe.skipIf(url === undefined)('case addresses in the database', () => {
  let db: TestDb
  let sql: TestDb['sql']

  beforeAll(async () => {
    if (url === undefined) return
    db = await createTestDb(url, 'cases')
    sql = db.sql
    await seedListedCases(sql)
  }, 120_000)

  beforeEach(async () => {
    await sql`truncate revisions, set_pages, case_addresses restart identity cascade`
    await seedSetsPuzzle(sql)
  })

  afterAll(async () => {
    if (url === undefined) return
    await db.drop()
  }, 60_000)

  const trySet = async (name: string | null, aliases: string[] = [], body = ''): Promise<SaveSetResult> => {
    const page = await findSetPage(sql, SET_ID.OLL)
    const base = page !== undefined ? (await latestSetRevision(sql, page.id))?.id ?? 0 : 0
    return await saveSetRevision(sql, { setId: SET_ID.OLL, baseRevisionId: base, record: { name, aliases, body }, summary: '', kind: 'edit', editor: NOBODY })
  }
  const tryCase = async (caseId: string, name: string | null, aliases: string[] = [], body = ''): Promise<SaveCaseResult> => {
    const page = await findCasePage(sql, SET_ID.OLL, caseId)
    const base = page !== undefined ? (await latestCaseRevision(sql, page.id))?.id ?? 0 : 0
    return await saveCaseRevision(sql, { setId: SET_ID.OLL, caseId, baseRevisionId: base, record: { name, aliases, body }, summary: '', kind: 'edit', editor: NOBODY })
  }
  const saveSet = async (...args: Parameters<typeof trySet>): Promise<void> => { expect(await trySet(...args)).toMatchObject({ ok: true }) }
  const saveCase = async (...args: Parameters<typeof tryCase>): Promise<void> => { expect(await tryCase(...args)).toMatchObject({ ok: true }) }

  /** What a path below /set/OLL/ leads to, as the case page reads it. */
  const find = async (path: string): ReturnType<typeof findCase> => await findCase(sql, OLL, path.split('/'))
  /** A case's canonical address now, below /set/OLL/. */
  const addressOf = async (caseId: string): Promise<string | undefined> => (await setCaseAddresses(sql, OLL)).get(caseId)
  const label = (caseId: string): string => ['A', 'B', 'C'][[A, B, C].indexOf(caseId)] ?? caseId
  /** The table as `key case state` lines, for a quick look. */
  const table = async (): Promise<string[]> => (await sql<Array<{ key: string, case_id: string, is_current: boolean, is_canonical: boolean }>>`
    select key, case_id, is_current, is_canonical from case_addresses where set_id = ${SET_ID.OLL} order by key`)
    .map((r) => `${r.key} ${label(r.case_id)} ${r.is_current ? (r.is_canonical ? 'canonical' : 'alias') : 'former'}`)

  it('has addresses from the set\'s name and aliases, not its id', async () => {
    await saveCase(A, 'OLL 1', ['Orient 2'])
    expect(await addressOf(A)).toBe('OLL 1')
    expect(await find('1')).toBeUndefined()
    await saveSet('OLL', ['Orient'])
    expect(await addressOf(A)).toBe('1')
    expect(await find('1')).toEqual({ caseId: A, redirect: undefined })
    expect(await find('2')).toEqual({ caseId: A, redirect: undefined }) // an alias loads in place
    expect(await find('3')).toBeUndefined()
    expect(await table()).toEqual(['1 A canonical', '2 A alias', 'oll 1 A former', 'orient 2 A former'])
  })

  it('reaches a case only by its addresses: a full name that has a short form is a 404 unless it is a former address', async () => {
    await saveCase(A, 'OLL Fish', ['Sune'])
    await saveSet('OLL')
    expect(await find('OLL_Fish')).toEqual({ caseId: A, redirect: 302 }) // an address it had before the set was named
    await saveCase(B, 'OLL Plain')
    await sql`delete from case_addresses where key = 'oll plain'`
    expect(await find('OLL_Plain')).toBeUndefined()
    expect(await find('Plain')).toEqual({ caseId: B, redirect: undefined })
    expect(await find('Fish')).toEqual({ caseId: A, redirect: undefined })
    expect(await find('sUNE')).toEqual({ caseId: A, redirect: undefined })
  })

  it('loads the canonical address spelled exactly, and redirects another spelling of it for good', async () => {
    await saveSet('OLL')
    await saveCase(A, 'OLL Big Fish')
    expect(await find('Big_Fish')).toEqual({ caseId: A, redirect: undefined })
    expect(await find('Big%20Fish')).toEqual({ caseId: A, redirect: 301 }) // a space spelled out is another spelling
    expect(await find('big_fish')).toEqual({ caseId: A, redirect: 301 })
    expect(await find('BIG FISH')).toEqual({ caseId: A, redirect: 301 })
  })

  it('needs no separator after the set\'s name, and treats letters and digits alike', async () => {
    await saveSet('OLL')
    await saveCase(A, 'OLL A')
    await saveCase(B, 'OLL_B')
    await saveCase(C, 'OLLC1')
    expect(await table()).toEqual(['a A canonical', 'b B canonical', 'c1 C canonical'])
    await saveCase(A, 'OLL')
    expect(await addressOf(A)).toBe('OLL') // only the prefix: it has no short form
    expect(await tryCase(B, 'OLLOLL')).toMatchObject({ ok: false, reason: 'addressClash', clash: { address: 'OLL', caseId: B, otherId: A } })
  })

  it('makes an address a case lets go of former, and lets another case claim it', async () => {
    await saveSet('OLL')
    await saveCase(A, 'OLL 1')
    await saveCase(A, 'OLL 2')
    expect(await find('1')).toEqual({ caseId: A, redirect: 302 })
    expect(await find('OLL_1')).toBeUndefined() // its full name was never an address, with the set named OLL
    expect(await find('2')).toEqual({ caseId: A, redirect: undefined })
    expect(await table()).toEqual(['1 A former', '2 A canonical'])
    // Claiming a former address takes it over, for good.
    await saveCase(B, 'OLL 1')
    expect(await find('1')).toEqual({ caseId: B, redirect: undefined })
    await saveCase(B, 'Other')
    expect(await find('1')).toEqual({ caseId: B, redirect: 302 })
    await saveCase(A, 'OLL 1')
    expect(await find('1')).toEqual({ caseId: A, redirect: undefined })
  })

  it('renames a set\'s cases\' addresses along with it, keeping the old ones as former', async () => {
    await saveSet('OLL')
    await saveCase(A, 'OLL 1', ['Orient 3'])
    await saveCase(B, 'Orient 2')
    await saveSet('Orient')
    expect(await table()).toEqual(['1 A former', '2 B canonical', '3 A alias', 'oll 1 A canonical', 'orient 2 B former', 'orient 3 A former'])
    expect(await find('2')).toEqual({ caseId: B, redirect: undefined })
    expect(await find('1')).toEqual({ caseId: A, redirect: 302 })
    expect(await find('OLL_1')).toEqual({ caseId: A, redirect: undefined })
    expect(await addressOf(A)).toBe('OLL 1')
  })

  it('refuses case saves whose new addresses are another case\'s current address', async () => {
    await saveSet('OLL')
    await saveCase(A, 'OLL 1', ['Fish'])
    await saveCase(B, '2')
    for (const [name, other] of [['1', A], ['OLL 2', B], ['OLL Fish', A], ['OLL_fish', A]] as const) {
      expect(await tryCase(C, name), name).toMatchObject({ ok: false, reason: 'addressClash', clash: { kind: 'taken', caseId: C, otherId: other } })
    }
    expect(await tryCase(C, 'Z', ['1'])).toMatchObject({ ok: false, reason: 'addressClash' })
    expect(await tryCase(C, `OLL ${B}`)).toMatchObject({ ok: false, reason: 'addressClash', clash: { kind: 'id', caseId: C, otherId: B } })
    // A former address is no clash: it is taken over.
    await saveCase(A, 'OLL 5', ['Fish'])
    await saveCase(C, 'OLL 1')
    expect(await find('1')).toEqual({ caseId: C, redirect: undefined })
  })

  it('lets a name that only differs by its full form from another\'s be, as only addresses are unique', async () => {
    await saveSet('OLL')
    await saveCase(A, 'OLL OLL 1') // at "OLL 1"
    await saveCase(B, 'OLL 1') // at "1"
    expect(await table()).toEqual(['1 B canonical', 'oll 1 A canonical'])
  })

  it('refuses a restore that would clash', async () => {
    await saveSet('OLL')
    await saveCase(A, 'OLL 1')
    await saveCase(A, 'OLL 4')
    await saveCase(B, '1')
    expect(await tryCase(A, 'OLL 1')).toMatchObject({ ok: false, reason: 'addressClash', clash: { caseId: A, otherId: B } })
  })

  it('refuses set saves that would make two cases\' addresses the same, naming one clash', async () => {
    await saveCase(A, 'OLL 1')
    await saveCase(B, 'Orient 1')
    await saveSet('OLL')
    expect(await trySet('OLL', ['Orient'])).toEqual({ ok: false, reason: 'addressClash', clash: { kind: 'taken', address: '1', caseId: B, otherId: A, setId: SET_ID.OLL } })
    expect(await trySet('Orient', ['OLL'])).toMatchObject({ ok: false, reason: 'addressClash' })
    await saveSet('Orient') // swapping one for the other is fine: each keeps one case
    expect(await table()).toEqual(['1 B canonical', 'oll 1 A canonical', 'orient 1 B former'])
    expect(await trySet('Orient', ['OLL'])).toMatchObject({ ok: false, reason: 'addressClash' })
  })

  it('refuses set saves that would make an address another case\'s name, alias or id', async () => {
    await saveCase(A, 'OLL 1', ['Fresh Two', `New ${C.toUpperCase()}`])
    await saveCase(B, '1', ['two'])
    expect(await trySet('OLL')).toMatchObject({ ok: false, clash: { kind: 'taken', address: '1', caseId: A, otherId: B } })
    expect(await trySet('Fresh')).toMatchObject({ ok: false, clash: { kind: 'taken', address: 'Two', caseId: A, otherId: B } })
    expect(await trySet('New')).toMatchObject({ ok: false, clash: { kind: 'id', caseId: A, otherId: C } })
    await saveSet('Other')
  })

  it('refuses a new claim on an address another case has, and lets the cases be edited otherwise', async () => {
    await saveCase(A, 'Fresh 72')
    await saveCase(B, '72')
    expect(await tryCase(B, 'OLL 72')).toMatchObject({ ok: true }) // no set name yet, so its own name
    await saveSet('Fresh')
    expect(await addressOf(A)).toBe('72')
    expect(await table()).toEqual(['72 A canonical', 'fresh 72 A former', 'oll 72 B canonical'])
    await saveCase(B, 'OLL 72', [], 'Only the text changes.')
    await saveCase(A, 'Fresh 72', [], 'Only the text changes.')
  })

  it('opens the case with an id however it is capitalized', async () => {
    await saveSet('OLL')
    await saveCase(A, 'Named')
    expect(await find(A.toUpperCase())).toEqual({ caseId: A, redirect: undefined })
    expect(await find(B)).toEqual({ caseId: B, redirect: undefined }) // an id needs no record
    expect(await find('nope')).toBeUndefined()
  })

  it('looks up former addresses with revision ids past the range of an int', async () => {
    await sql`alter table revisions alter column id restart with 2147483648`
    await saveSet('OLL')
    await saveCase(A, 'OLL 1')
    await saveCase(A, 'OLL 2')
    expect(await find('1')).toEqual({ caseId: A, redirect: 302 })
    expect(await find('unknown')).toBeUndefined()
  })

  it('looks a path up in one query on the table, whatever the revision histories hold', async () => {
    await saveSet('OLL')
    await saveCase(A, 'OLL 1', ['Sune'])
    await saveCase(A, 'OLL 2', ['Sune'])
    const queries: string[] = []
    const counted = postgres(url ?? '', { max: 1, connection: { search_path: `${db.schema},public` }, debug: (_c, query) => { queries.push(query) } })
    try {
      for (const path of ['2', '1', 'Sune', 'nope']) {
        queries.length = 0
        await findCase(counted, OLL, [path])
        expect(queries, path).toHaveLength(1)
        expect(queries[0], path).toContain('case_addresses')
        expect(queries[0], path).not.toContain('revisions')
      }
    } finally {
      await counted.end()
    }
  })

  it('rebuilds from history the table that saves kept', async () => {
    await saveSet('OLL', ['Orient'])
    await saveCase(A, 'OLL 1', ['Sune', 'Orient 9'])
    await saveCase(B, 'Orient 2')
    await saveCase(A, 'OLL 3', ['Sune'])
    await saveSet('Orient')
    await saveCase(C, 'OLL 1')
    await saveCase(B, 'Zed')
    await saveCase(A, null)
    await saveSet('OLL', ['Orient'])
    await saveCase(B, 'Orient 2')
    const kept = await sql<Array<{ set_id: string, key: string, case_id: string, spelling: string, is_current: boolean, is_canonical: boolean }>>`
      select set_id, key, case_id, spelling, is_current, is_canonical from case_addresses order by set_id collate "C", key collate "C"`
    const { rows, clashes } = await replayAddresses(sql)
    expect(clashes).toEqual([])
    const rebuilt = [...rows].flatMap(([setId, stored]) => [...stored.values()].map((r) => ({
      set_id: setId, key: r.key, case_id: r.caseId, spelling: r.spelling, is_current: r.current, is_canonical: r.canonical
    }))).sort((a, b) => `${a.set_id}/${a.key}` < `${b.set_id}/${b.key}` ? -1 : 1)
    expect(kept.length > 5).toBe(true)
    expect(rebuilt).toEqual(kept)
  })

  it('keeps the extension every suite needs out of any suite\'s schema', async () => {
    const [at] = await sql<Array<{ s: string }>>`select n.nspname as s from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'unaccent'`
    expect(at?.s).not.toMatch(/^test_/)
  })

  // Both writers are held at their insert, after their checks, so the two always overlap.
  it.each(['case', 'set'] as const)('commits only one of an overlapping case and set save that would clash, the %s first', async (first) => {
    if (url === undefined) return
    await saveCase(B, '8')
    const writers = [connect(url, { max: 1, searchPath: `${db.schema},public` }), connect(url, { max: 1, searchPath: `${db.schema},public` })] as const
    try {
      const pids = await Promise.all(writers.map(async (w) => (await w<Array<{ pid: number }>>`select pg_backend_pid() as pid`)[0]?.pid ?? 0))
      const waiting = async (): Promise<number> =>
        (await sql<Array<{ n: number }>>`select count(*)::int as n from pg_stat_activity where pid = any(${pids}::int[]) and wait_event_type = 'Lock'`)[0]?.n ?? 0
      const common = { baseRevisionId: 0, summary: '', kind: 'edit' as const, editor: NOBODY }
      const saves = {
        case: async () => await saveCaseRevision(writers[0], { ...common, setId: SET_ID.OLL, caseId: A, record: { name: 'Old 8', aliases: [], body: '' } }),
        set: async () => await saveSetRevision(writers[1], { ...common, setId: SET_ID.OLL, record: { name: 'Old', aliases: [], body: '' } })
      }
      const running: Array<Promise<SaveCaseResult | SaveSetResult>> = []
      await db.admin.begin(async (barrier) => {
        await barrier`lock table ${barrier(db.schema)}.revisions in share mode`
        for (const [i, who] of (first === 'case' ? ['case', 'set'] as const : ['set', 'case'] as const).entries()) {
          running.push(saves[who]())
          await expect.poll(waiting, { timeout: 10_000 }).toBe(i + 1)
        }
      })
      const results = await Promise.all(running)
      expect(results.map((r) => r.ok)).toEqual([true, false])
      expect(results[1]).toMatchObject({ reason: 'addressClash' })
    } finally {
      await Promise.all(writers.map(async (w) => { await w.end() }))
    }
  }, 30_000)

  it('cleans up only schemas it made itself', async () => {
    if (url === undefined) return
    const stale = 'test_cases_1000000000000_abcdef'
    const others = ['test_cases_2026_snapshot', 'test_cases_1000000000000_abcdef_copy']
    const exists = async (): Promise<string[]> => (await db.admin<Array<{ s: string }>>`
      select schema_name as s from information_schema.schemata where schema_name = any(${[stale, ...others]}::text[])`).map((r) => r.s).sort()
    try {
      for (const name of [stale, ...others]) await db.admin`create schema if not exists ${db.admin(name)}`
      const next = await createTestDb(url, 'cases')
      await next.drop()
      expect(await exists()).toEqual([...others].sort())
    } finally {
      for (const name of [stale, ...others]) await db.admin`drop schema if exists ${db.admin(name)} cascade`
    }
  }, 60_000)
})
