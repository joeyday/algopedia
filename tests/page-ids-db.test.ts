// Assigning page ids and moving the data that was there before them, against
// Postgres. Like the search tests, these run only when SEARCH_TEST_DATABASE_URL
// names a database to build a throwaway schema in, which is dropped afterwards.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ANALYZER_VERSION, analyze } from '../src/lib/analyzer'
import { enumerateCases } from '../src/lib/analyzer/cases'
import { ALG_SETS, SET_ID, SET_PUZZLE_ID } from '../src/lib/analyzer/sets'
import { isPageId } from '../src/lib/page-ids'
import { createAlg, findAlgByPageId, reanalyze } from '../src/lib/server/algs'
import { caseIdFor, caseIdsOf, createCase, ensureBuiltInPages, findCaseId, listedCases, resolveCase, setCaseIds } from '../src/lib/server/case-ids'
import { findCasePage, latestCaseRevision, saveCaseRevision } from '../src/lib/server/case-pages'
import { currentMethods, saveMethodRevision } from '../src/lib/server/methods'
import { assignPageId, findPageById, nameTakenAsId, pageKinds, registerPageIds } from '../src/lib/server/page-ids'
import { findSetPage, latestSetRevision, saveSetRevision } from '../src/lib/server/set-pages'
import type postgres from 'postgres'
import after from '../db/migrations/010_page_ids'
import { legacyCaseId, seedListedCases, testCases, useTestCaseIds } from './case-registry'
import { createTestDb, seedSetsPuzzle, THREE_PUZZLE, type TestDb } from './test-db'

useTestCaseIds()

/** The step that follows 010_page_ids.sql in the same transaction, as scripts/migrate.ts runs it. */
const companion = async (tx: postgres.TransactionSql<{ bigint: number }>): Promise<void> => { await after(tx) }

const url = process.env.SEARCH_TEST_DATABASE_URL
const NOBODY = { ipHash: null, prefixHash: null }

describe.skipIf(url === undefined)('page ids in the database', () => {
  let db: TestDb
  let sql: TestDb['sql']

  beforeAll(async () => {
    if (url === undefined) return
    db = await createTestDb(url, 'pageids')
    sql = db.sql
  }, 120_000)

  beforeEach(async () => {
    await sql`truncate revisions, case_pages, set_pages, algs, methods, case_addresses, search_docs, pages restart identity cascade`
    await seedSetsPuzzle(sql)
    useTestCaseIds() // what this process knows of the cases is only the listed ones again
    await seedListedCases(sql)
  })

  afterAll(async () => {
    if (url === undefined) return
    await db.drop()
  }, 60_000)

  /** How many pages there are besides the listed cases each test starts with. */
  const count = async (): Promise<number> => ((await sql<Array<{ n: number }>>`select count(*)::int as n from pages`)[0]?.n ?? -1) - testCases().length - 1 // the cases each test starts with, and the 3×3×3
  const rawCount = async (): Promise<number> => (await sql<Array<{ n: number }>>`select count(*)::int as n from pages`)[0]?.n ?? -1
  const addAlg = async (text: string): Promise<Awaited<ReturnType<typeof createAlg>>> => {
    const r = await analyze(text)
    if (!r.ok) throw new Error(r.error)
    return await createAlg(sql, r.analysis, NOBODY)
  }

  describe('assigning', () => {
    it('records a random id of the right shape and kind', async () => {
      const id = await assignPageId(sql, 'alg')
      expect(isPageId(id)).toBe(true)
      expect(await pageKinds(sql, [id])).toEqual(new Map([[id, 'alg']]))
      expect(await count()).toBe(1)
    })

    it('picks again when an id is taken, whatever kind of page has it', async () => {
      const first = await assignPageId(sql, 'set', () => 'aaaaaaaa')
      expect(first).toBe('aaaaaaaa')
      const tried: string[] = []
      const queue = ['aaaaaaaa', 'aaaaaaaa', 'bbbbbbbb']
      const second = await assignPageId(sql, 'method', () => { const id = queue.shift() ?? 'zzzzzzzz'; tried.push(id); return id })
      expect(second).toBe('bbbbbbbb')
      expect(tried).toEqual(['aaaaaaaa', 'aaaaaaaa', 'bbbbbbbb'])
      expect(await pageKinds(sql, ['aaaaaaaa', 'bbbbbbbb'])).toEqual(new Map([['aaaaaaaa', 'set'], ['bbbbbbbb', 'method']]))
      expect(await count()).toBe(2)
    })

    it('gives up, rather than loop for ever, when every id it is offered is taken', async () => {
      await assignPageId(sql, 'alg', () => 'cccccccc')
      await expect(assignPageId(sql, 'alg', () => 'cccccccc')).rejects.toThrow(/free page id/)
      expect(await count()).toBe(1)
    })

    it('lets two writers at once take different ids', async () => {
      const ids = await Promise.all(Array.from({ length: 20 }, async () => await assignPageId(sql, 'alg')))
      expect(new Set(ids).size).toBe(20)
      expect(await count()).toBe(20)
    })

    it('never reuses an id: a page that has gone keeps its row', async () => {
      const id = await assignPageId(sql, 'alg', () => 'dddddddd')
      await expect(sql`delete from pages where id = ${id}`).resolves.toBeDefined() // the table lets a row go; a page's own foreign key does not
      const [alg] = await sql<Array<{ id: number }>>`insert into pages (id, kind) values ('eeeeeeee', 'alg') returning 1 as id`
      expect(alg).toBeDefined()
      await sql`insert into algs (canonical, page_id, analysis, analyzer_version) values ('R U', 'eeeeeeee', '{}', 1)`
      await expect(sql`delete from pages where id = 'eeeeeeee'`).rejects.toThrow()
    })

    it('refuses an id of the wrong shape or kind', async () => {
      await expect(sql`insert into pages (id, kind) values ('ABCDEFGH', 'alg')`).rejects.toThrow()
      await expect(sql`insert into pages (id, kind) values ('abc', 'alg')`).rejects.toThrow()
      await expect(sql`insert into pages (id, kind) values ('abcdefgh', 'widget')`).rejects.toThrow()
    })
  })

  describe('registering ids that were assigned before', () => {
    it('records them once, and refuses one that belongs to another kind', async () => {
      await registerPageIds(sql, 'case', ['11111111', '22222222'])
      await registerPageIds(sql, 'case', ['11111111', '33333333'])
      expect(await count()).toBe(3)
      await expect(registerPageIds(sql, 'set', ['11111111'])).rejects.toThrow(/other kinds/)
    })

    it('records every built-in set and gives every case the engine lists its row, with a random stored id, and nothing twice', async () => {
      await sql`truncate case_pages, pages restart identity cascade`
      await seedSetsPuzzle(sql)
      setCaseIds([])
      await ensureBuiltInPages(sql)
      const listed = ALG_SETS.reduce((n, s) => n + (enumerateCases(s.id)?.cases.length ?? 0), 0)
      const rows = await sql<Array<{ set_id: string, case_key: string, case_id: string }>>`select set_id, case_key, case_id from case_pages`
      expect(rows).toHaveLength(listed)
      expect(await rawCount()).toBe(ALG_SETS.length + listed + 1) // the 3×3×3 is a page too
      expect(new Set(rows.map((r) => r.case_id)).size).toBe(listed)
      expect(rows.every((r) => isPageId(r.case_id))).toBe(true)
      // Assigned at random, not worked out: they are not what the old rule gives.
      const old = new Map(testCases().map((c) => [`${c.setId}\n${c.key}`, c.id]))
      expect(rows.filter((r) => old.get(`${r.set_id}\n${r.case_key}`) === r.case_id).length).toBeLessThan(5)
      // The table the code reads has them all, and a second run changes nothing.
      for (const r of rows) expect(caseIdFor(r.set_id, r.case_key)).toBe(r.case_id)
      await ensureBuiltInPages(sql)
      expect(await sql`select 1 from case_pages`).toHaveLength(listed)
      expect(await rawCount()).toBe(ALG_SETS.length + listed + 1) // the 3×3×3 is a page too
      const kinds = await pageKinds(sql, [SET_ID.PLL, rows[0]?.case_id ?? ''])
      expect(kinds.get(SET_ID.PLL)).toBe('set')
      expect(kinds.get(rows[0]?.case_id ?? '')).toBe('case')
    }, 120_000)

    it('makes the row of a listed case a set gains later, and leaves the others as they are', async () => {
      const [gone] = testCases()
      if (gone === undefined) throw new Error('No cases.')
      await sql`delete from case_pages where set_id = ${gone.setId} and case_key = ${gone.key}`
      setCaseIds(testCases().filter((c) => c.setId !== gone.setId || c.key !== gone.key)) // a process that doesn't know it
      await ensureBuiltInPages(sql)
      const [row] = await sql<Array<{ case_id: string }>>`select case_id from case_pages where set_id = ${gone.setId} and case_key = ${gone.key}`
      expect(isPageId(row?.case_id ?? '')).toBe(true)
      expect(row?.case_id).not.toBe(gone.id)
      expect(caseIdFor(gone.setId, gone.key)).toBe(row?.case_id)
      const [other] = testCases().slice(1)
      expect(caseIdFor(other?.setId ?? '', other?.key ?? '')).toBe(other?.id)
    }, 60_000)
  })

  describe('algs', () => {
    it('get an id when they are added, which comes back by it, and keep it', async () => {
      const { alg, created } = await addAlg("R U R' U R U2 R'")
      expect(created).toBe(true)
      expect(isPageId(alg.page_id)).toBe(true)
      expect((await findAlgByPageId(sql, alg.page_id))?.canonical).toBe(alg.canonical)
      expect(await findAlgByPageId(sql, 'aaaaaaaa')).toBeUndefined()
      expect(await findPageById(sql, alg.page_id)).toEqual({ kind: 'alg', id: alg.page_id })
      const again = await addAlg("R U R' U R U2 R'")
      expect(again.created).toBe(false)
      expect(again.alg.page_id).toBe(alg.page_id)
    })

    it('use no id when they were there already, and record the cases they solve', async () => {
      const { alg } = await addAlg("R U R' U R U2 R'")
      const before = await count()
      await addAlg("R U R' U R U2 R'")
      expect(await count()).toBe(before)
      const sets = (await sql<Array<{ analysis: { sets: Array<{ id: string, caseId: string }> } }>>`select analysis from algs where id = ${alg.id}`)[0]?.analysis.sets ?? []
      expect(sets.length).toBeGreaterThan(1)
      const kinds = await pageKinds(sql, sets.map((s) => s.caseId))
      for (const s of sets) expect(kinds.get(s.caseId), s.caseId).toBe('case')
      // Every one of the ids is different, whatever the kind of page.
      expect(new Set([alg.page_id, ...sets.map((s) => s.caseId)]).size).toBe(sets.length + 1)
    })

    it('a case of an unlisted set (F2L) is a page once an alg solves it', async () => {
      const { alg } = await addAlg("R U R'")
      const f2l = alg.analysis.sets.find((s) => s.id === SET_ID.F2L)
      expect(f2l).toBeDefined()
      expect(await findPageById(sql, f2l?.caseId ?? '')).toEqual({ kind: 'case', id: f2l?.caseId, setId: SET_ID.F2L })
    })
  })

  describe('sets and cases', () => {
    it('record their ids on their first edit, and share one id space with the rest', async () => {
      const case1 = listedCases(SET_ID.OLL)?.[0]?.id ?? ''
      expect(await findPageById(sql, SET_ID.OLL)).toEqual({ kind: 'set', id: SET_ID.OLL }) // known from the code before it has a record
      expect(await findPageById(sql, case1)).toEqual({ kind: 'case', id: case1, setId: SET_ID.OLL })
      const set = await saveSetRevision(sql, { setId: SET_ID.OLL, baseRevisionId: 0, record: { name: 'Orient', aliases: [], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
      expect(set.ok).toBe(true)
      const kase = await saveCaseRevision(sql, { setId: SET_ID.OLL, caseId: case1, baseRevisionId: 0, record: { name: 'OLL 1', aliases: [], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
      expect(kase.ok).toBe(true)
      expect(await pageKinds(sql, [SET_ID.OLL, case1])).toEqual(new Map([[SET_ID.OLL, 'set'], [case1, 'case']]))
      const page = await findSetPage(sql, SET_ID.OLL)
      expect((await latestSetRevision(sql, page?.id ?? 0))?.name).toBe('Orient')
      expect(await findCasePage(sql, SET_ID.OLL, case1)).toBeDefined()
    })

    it('cannot be given a name that is the id of any page, whatever its kind', async () => {
      const { alg } = await addAlg("R U R' U R U2 R'")
      const [case1 = '', case2 = ''] = (listedCases(SET_ID.OLL) ?? []).map((c) => c.id)
      for (const name of [alg.page_id, alg.page_id.toUpperCase(), SET_ID.PLL, case2, ` ${case2} `]) {
        const set = await saveSetRevision(sql, { setId: SET_ID.OLL, baseRevisionId: 0, record: { name, aliases: [], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
        expect(set, name).toMatchObject({ ok: false, reason: 'idTaken' })
        const withAlias = await saveSetRevision(sql, { setId: SET_ID.OLL, baseRevisionId: 0, record: { name: 'Orient', aliases: [name], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
        expect(withAlias, name).toMatchObject({ ok: false, reason: 'idTaken' })
        const kase = await saveCaseRevision(sql, { setId: SET_ID.OLL, caseId: case1, baseRevisionId: 0, record: { name, aliases: [], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
        expect(kase.ok, name).toBe(false)
        const revert = await saveCaseRevision(sql, { setId: SET_ID.OLL, caseId: case1, baseRevisionId: 0, record: { name: 'Fine', aliases: [name], body: '' }, summary: '', kind: 'revert', restoresRevisionId: 1, editor: NOBODY })
        expect(revert.ok, name).toBe(false)
        const method = await saveMethodRevision(sql, { baseRevisionId: 0, record: { puzzleId: THREE_PUZZLE, name: 'Roux', aliases: [name], setIds: [], body: '' }, summary: '', kind: 'create', editor: NOBODY })
        expect(method, name).toMatchObject({ ok: false, reason: 'idTaken' })
      }
      // No page may take its own id either, in any capitalization; an ordinary name is fine.
      for (const own of [SET_ID.OLL, SET_ID.OLL.toUpperCase()]) {
        const set = await saveSetRevision(sql, { setId: SET_ID.OLL, baseRevisionId: 0, record: { name: own, aliases: [], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
        expect(set, own).toMatchObject({ ok: false, reason: 'idTaken' })
      }
      const ownCase = await saveCaseRevision(sql, { setId: SET_ID.OLL, caseId: case1, baseRevisionId: 0, record: { name: case1.toUpperCase(), aliases: [], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
      expect(ownCase).toMatchObject({ ok: false })
      expect(await nameTakenAsId(sql, [case1])).toEqual({ name: case1, id: case1 })
      expect(await nameTakenAsId(sql, ['T-perm', 'Antisune'])).toBeUndefined()
      expect(await nameTakenAsId(sql, ['T-perm', case2.toUpperCase()])).toEqual({ name: case2.toUpperCase(), id: case2 })
    })
  })

  describe('ids and names that are alike', () => {
    it('never assigns an id that a set, case or method is named, whichever came first', async () => {
      const case1 = listedCases(SET_ID.OLL)?.[0]?.id ?? ''
      const method = await saveMethodRevision(sql, { baseRevisionId: 0, record: { puzzleId: THREE_PUZZLE, name: 'abcd1234', aliases: ['Zzzz0000'], setIds: [], body: '' }, summary: '', kind: 'create', editor: NOBODY })
      expect(method.ok).toBe(true)
      const kase = await saveCaseRevision(sql, { setId: SET_ID.OLL, caseId: case1, baseRevisionId: 0, record: { name: 'Antisune', aliases: ['CASE9999'], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
      expect(kase).toMatchObject({ ok: true })
      const set = await saveSetRevision(sql, { setId: SET_ID.OLL, baseRevisionId: 0, record: { name: 'Orient', aliases: ['SETNAME1'], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
      expect(set).toMatchObject({ ok: true })
      const queue = ['abcd1234', 'zzzz0000', 'antisune', 'case9999', 'setname1', 'fresh123']
      const tried: string[] = []
      const id = await assignPageId(sql, 'alg', () => { const next = queue.shift() ?? 'zzzzzzzz'; tried.push(next); return next })
      expect(id).toBe('fresh123')
      expect(tried).toEqual(['abcd1234', 'zzzz0000', 'antisune', 'case9999', 'setname1', 'fresh123'])
      // Only a current name counts: one that was dropped is free.
      const [m] = await currentMethods(sql)
      await saveMethodRevision(sql, { methodId: m?.id ?? 0, baseRevisionId: m?.revisionId ?? 0, record: { puzzleId: THREE_PUZZLE, name: 'Roux', aliases: [], setIds: [], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
      expect(await assignPageId(sql, 'alg', () => 'abcd1234')).toBe('abcd1234')
    })

    it('skips the ids that the names of a page not yet written would be, and the names the code gives sets', async () => {
      const queue = ['antisune', 'abcd1234', 'fresh456']
      const tried: string[] = []
      const id = await assignPageId(sql, 'method', () => { const next = queue.shift() ?? 'zzzzzzzz'; tried.push(next); return next }, ['antisune', 'abcd1234'])
      expect(tried).toEqual(['antisune', 'abcd1234', 'fresh456'])
      expect(id).toBe('fresh456')
      // A set built with a name of eight letters and digits: no page may get it as an id.
      const set = ALG_SETS[0] as { name: string }
      const was = set.name
      set.name = 'Builtin1'
      try {
        const next = ['builtin1', 'fresh789']
        expect(await assignPageId(sql, 'alg', () => next.shift() ?? 'zzzzzzzz')).toBe('fresh789')
      } finally {
        set.name = was
      }
    })
  })

  describe('cases of an unlisted set (F2L)', () => {
    const KEY = 'an f2l key'

    it('get a random stored id when they are created, and the same case reached again has the same id', async () => {
      const id = await createCase(sql, SET_ID.F2L, KEY, () => 'f2lcase1')
      expect(id).toBe('f2lcase1')
      expect(await pageKinds(sql, ['f2lcase1'])).toEqual(new Map([['f2lcase1', 'case']]))
      expect(await sql`select case_id from case_pages where set_id = ${SET_ID.F2L} and case_key = ${KEY}`).toEqual([{ case_id: 'f2lcase1' }])
      // Reached again, by the table the code reads, by the database, and by asking to create it: the id it has.
      expect(findCaseId(SET_ID.F2L, KEY)).toBe('f2lcase1')
      setCaseIds(testCases())
      expect(await resolveCase(sql, SET_ID.F2L, KEY, false)).toBe('f2lcase1')
      expect(await resolveCase(sql, SET_ID.F2L, KEY, true)).toBe('f2lcase1')
      expect(await createCase(sql, SET_ID.F2L, KEY, () => 'f2lcase2')).toBe('f2lcase1') // a writer that got there first wins, and the id taken goes back
      expect(await pageKinds(sql, ['f2lcase2'])).toEqual(new Map())
      expect(await findPageById(sql, 'f2lcase1')).toEqual({ kind: 'case', id: 'f2lcase1', setId: SET_ID.F2L })
    })

    it('are made by adding an alg, with a random id, and not by reading', async () => {
      const analysis = await analyze("R U R'")
      if (!analysis.ok) throw new Error(analysis.error)
      const before = await count()
      const key = analysis.analysis.sets.find((s) => s.id === SET_ID.F2L)?.caseKey ?? ''
      expect((await caseIdsOf(sql, analysis.analysis, false)).get(SET_ID.F2L)).toBeUndefined()
      expect(await count()).toBe(before)
      const { alg } = await addAlg("R U R'")
      const stored = alg.analysis.sets.find((s) => s.id === SET_ID.F2L)?.caseId ?? ''
      expect(isPageId(stored)).toBe(true)
      expect(stored).not.toBe(legacyCaseId('F2L', key)) // assigned, not worked out
      expect(await sql`select case_id from case_pages where set_id = ${SET_ID.F2L} and case_key = ${key}`).toEqual([{ case_id: stored }])
      // The alg again, and the alg's analysis recomputed, resolve to the same stored id.
      setCaseIds(testCases()) // as if a process that has never seen it
      expect((await caseIdsOf(sql, analysis.analysis, false)).get(SET_ID.F2L)).toBe(stored)
      await sql`update algs set analyzer_version = 1 where id = ${alg.id}`
      const again = await findAlgByPageId(sql, alg.page_id)
      expect(again?.analyzer_version).toBeGreaterThan(1)
      expect(again?.analysis.sets.find((s) => s.id === SET_ID.F2L)?.caseId).toBe(stored)
    })

    it('makes no case when it only reads: an alg from a newer analyzer, and a reanalysis that lost the race', async () => {
      const { alg } = await addAlg("R U R'")
      const f2l = alg.analysis.sets.find((x) => x.id === SET_ID.F2L)?.caseId ?? ''
      const cases = async (): Promise<number> => (await sql<Array<{ n: number }>>`select count(*)::int as n from case_pages`)[0]?.n ?? -1
      const forgetCase = async (): Promise<void> => {
        await sql`delete from case_pages where case_id = ${f2l}`
        await sql`delete from pages where id = ${f2l}`
        setCaseIds(testCases())
      }
      // Written by a newer analyzer: shown by fresh analysis, in memory, with the case it has the stored id of, and nothing made.
      await forgetCase()
      const rowsBefore = await cases()
      const pagesBefore = await rawCount()
      await sql`update algs set analyzer_version = ${ANALYZER_VERSION + 1} where id = ${alg.id}`
      const shown = await findAlgByPageId(sql, alg.page_id)
      expect(shown?.analyzer_version).toBe(ANALYZER_VERSION)
      expect(shown?.analysis.sets.find((x) => x.id === SET_ID.F2L)?.caseId).toBe(f2l)
      expect(await cases()).toBe(rowsBefore)
      expect(await rawCount()).toBe(pagesBefore)
      expect((await sql<Array<{ analyzer_version: number }>>`select analyzer_version from algs where id = ${alg.id}`)[0]?.analyzer_version).toBe(ANALYZER_VERSION + 1) // and not written back
      // A reanalysis that lost the race: another writer already moved the row on, so this one writes nothing, cases included.
      await sql`update algs set analyzer_version = ${ANALYZER_VERSION} where id = ${alg.id}`
      const stale = { ...alg, analyzer_version: ANALYZER_VERSION - 1 }
      const result = await reanalyze(sql, stale)
      expect(result.analyzer_version).toBe(ANALYZER_VERSION)
      expect(await cases()).toBe(rowsBefore)
      expect(await rawCount()).toBe(pagesBefore)
      // A reanalysis that wins does make it, in the one transaction that writes the analysis.
      await sql`update algs set analyzer_version = ${ANALYZER_VERSION - 1} where id = ${alg.id}`
      const won = await reanalyze(sql, stale)
      const made = won.analysis.sets.find((x) => x.id === SET_ID.F2L)?.caseId ?? ''
      expect(await cases()).toBe(rowsBefore + 1)
      expect(await sql`select 1 from case_pages where case_id = ${made}`).toHaveLength(1)
      expect((await sql<Array<{ analysis: { sets: Array<{ caseId: string }> } }>>`select analysis from algs where id = ${alg.id}`)[0]?.analysis.sets.map((x) => x.caseId)).toContain(made)
    })

    it('are created by reanalysis too, when it finds one the site has no row for', async () => {
      const { alg } = await addAlg("R U R'")
      const f2l = alg.analysis.sets.find((s) => s.id === SET_ID.F2L)?.caseId ?? ''
      // As if the case was new to the site: no row, and an analysis made by an older analyzer.
      await sql`delete from case_pages where case_id = ${f2l}`
      await sql`delete from pages where id = ${f2l}`
      setCaseIds(testCases())
      await sql`update algs set analyzer_version = 1 where id = ${alg.id}`
      expect(await findPageById(sql, f2l)).toBeUndefined()
      const again = await findAlgByPageId(sql, alg.page_id)
      const made = again?.analysis.sets.find((s) => s.id === SET_ID.F2L)?.caseId ?? ''
      expect(isPageId(made)).toBe(true)
      expect(await findPageById(sql, made)).toEqual({ kind: 'case', id: made, setId: SET_ID.F2L })
      expect(await nameTakenAsId(sql, [made])).toEqual({ name: made, id: made })
    })
  })

  describe('methods', () => {
    it('get an id on creation, and keep it through renames and edits', async () => {
      const made = await saveMethodRevision(sql, { baseRevisionId: 0, record: { puzzleId: THREE_PUZZLE, name: 'CFOP', aliases: [], setIds: [SET_ID.F2L], body: '' }, summary: '', kind: 'create', editor: NOBODY })
      if (!made.ok) throw new Error(JSON.stringify(made))
      const [m] = await currentMethods(sql)
      expect(isPageId(m?.pageId ?? '')).toBe(true)
      expect(await findPageById(sql, m?.pageId ?? '')).toEqual({ kind: 'method', id: m?.pageId, puzzleId: SET_PUZZLE_ID })
      const renamed = await saveMethodRevision(sql, { methodId: made.methodId, baseRevisionId: made.id, record: { puzzleId: THREE_PUZZLE, name: 'Fridrich', aliases: ['CFOP'], setIds: [SET_ID.F2L], body: 'x' }, summary: '', kind: 'edit', editor: NOBODY })
      expect(renamed.ok).toBe(true)
      expect((await currentMethods(sql))[0]?.pageId).toBe(m?.pageId)
      const second = await saveMethodRevision(sql, { baseRevisionId: 0, record: { puzzleId: THREE_PUZZLE, name: 'Roux', aliases: [], setIds: [], body: '' }, summary: '', kind: 'create', editor: NOBODY })
      expect(second.ok).toBe(true)
      const ids = (await currentMethods(sql)).map((x) => x.pageId)
      expect(new Set(ids).size).toBe(2)
    })
  })
})

describe.skipIf(url === undefined)('the migration that gives pages their ids', () => {
  let db: TestDb
  let sql: TestDb['sql']
  const dir = new URL('../db/migrations/', import.meta.url)
  const read = (name: string): string => readFileSync(new URL(name, dir), 'utf8')

  beforeAll(async () => {
    if (url === undefined) return
    db = await createTestDb(url, 'pageidsmig', '010')
    sql = db.sql
  }, 120_000)

  afterAll(async () => {
    if (url === undefined) return
    await db.drop()
  }, 60_000)

  /** A case id as the site had them before: from the engine, for a set it lists. */
  const oll = (enumerateCases(SET_ID.OLL)?.cases ?? []).map((c) => ({ ...c, id: legacyCaseId('OLL', c.key) }))
  const pll = (enumerateCases(SET_ID.PLL)?.cases ?? []).map((c) => ({ ...c, id: legacyCaseId('PLL', c.key) }))
  const analysisOf = (sets: Array<[string, string]>): object => ({
    analyzerVersion: 8,
    canonical: 'x',
    moves: 'x',
    closingRotation: '',
    stm: 7,
    netEffect: {},
    caseState: {},
    sets: sets.map(([id, caseId]) => ({ id, name: id, diagram: '<svg/>', caseId }))
  })

  it('moves what was stored by set name to the set ids, and gives every alg and method an id, keeping the case ids', async () => {
    const [c1, c2] = [oll[0]?.id ?? '', oll[1]?.id ?? '']
    const [p1] = [pll[0]?.id ?? '']
    const f2lCase = 'f2lcase1' // an unlisted set's case, known only from an alg that solves it
    // The site as it was: sets by name, algs with analyses that name them, a method that lists them.
    await sql`insert into algs (canonical, analysis, analyzer_version) values ('R U R′', ${sql.json(analysisOf([['F2L', f2lCase], ['OLL', c1]]))}, 8), ('R U2 R′', ${sql.json(analysisOf([['PLL', p1]]))}, 7), ('R2', ${sql.json(analysisOf([]))}, 7), ('R U2', ${sql.json(analysisOf([['LSE', 'zzzzzzzz']]))}, 8)`
    await sql`insert into revisions (alg_id, body, summary, kind) select id, '', 'Added this alg', 'create' from algs`
    await sql`insert into set_pages (set_id) values ('PLL'), ('OLL')`
    await sql`insert into revisions (set_page_id, name, aliases, body, summary, kind) select id, null, '{}', 'about', '', 'edit' from set_pages`
    await sql`insert into case_pages (set_id, case_id) values ('OLL', ${c1}), ('OLL', ${c2}), ('F2L', ${f2lCase})`
    const f2lKeys = new Map<string, string>() // the F2L cases the algs solve, by key, with the id each is stored under
    for (const [alg, stored] of [['R U R′', f2lCase], ['R U2 R′', undefined]] as const) {
      const r = await analyze(alg)
      const key = r.ok ? r.analysis.sets.find((x) => x.id === SET_ID.F2L)?.caseKey : undefined
      if (key === undefined) throw new Error(`${alg} isn't in F2L.`)
      f2lKeys.set(key, stored ?? legacyCaseId('F2L', key)) // an analysis that lacks it gets the id the old rule gave
    }
    await sql`insert into revisions (case_page_id, name, aliases, body, summary, kind) select id, 'Sune ' || id, '{}', 'about', '', 'edit' from case_pages`
    await sql`insert into case_addresses (set_id, key, case_id, spelling, is_current, is_canonical) values ('OLL', 'sune', ${c1}, 'Sune', true, true)`
    await sql`insert into methods default values`
    await sql`insert into methods default values`
    await sql`insert into revisions (method_id, name, aliases, set_ids, body, summary, kind) select id, 'M' || id, '{}', array['F2L', 'OLL', 'PLL', 'LSE'], '', '', 'create' from methods`
    const oldTerms = (await sql<Array<{ terms: string[] }>>`select terms from search_docs where kind = 'case' limit 1`)[0]?.terms ?? []
    expect(oldTerms).toContain('oll') // the old documents held the set's old id as a term

    await sql.begin(async (tx) => {
      await tx.unsafe(read('010_page_ids.sql'))
      await companion(tx)
      await tx.unsafe(read('011_page_ids_required.sql'))
    })

    // Stored references to sets, history included, use the new ids.
    expect((await sql<Array<{ set_id: string }>>`select set_id from set_pages order by set_id`).map((r) => r.set_id)).toEqual([SET_ID.OLL, SET_ID.PLL].sort())
    // Every case has its row, with its key and the id it had: the edited ones kept theirs and gained their keys, the
    // listed ones got rows, and the F2L cases the algs solve got rows with the ids their analyses stored.
    const caseRows = await sql<Array<{ set_id: string, case_key: string, case_id: string }>>`select set_id, case_key, case_id from case_pages`
    const byKey = new Map(caseRows.map((r) => [`${r.set_id}\n${r.case_key}`, r.case_id]))
    expect(caseRows).toHaveLength(testCases().length + f2lKeys.size)
    for (const c of testCases()) expect(byKey.get(`${c.setId}\n${c.key}`), `${c.setId} ${c.key}`).toBe(c.id)
    for (const [key, id] of f2lKeys) expect(byKey.get(`${SET_ID.F2L}\n${key}`)).toBe(id)
    expect(caseRows.filter((r) => r.set_id === SET_ID.OLL && [c1, c2].includes(r.case_id)).map((r) => r.case_key).sort()).toEqual(oll.filter((c) => [c1, c2].includes(c.id)).map((c) => c.key).sort())
    expect(await sql`select 1 from case_pages where case_key is null`).toHaveLength(0)
    expect(await sql`select id from case_pages where case_id = any(${[c1, c2, f2lCase]})`).toHaveLength(3) // the edited pages were kept, and their history with them
    expect(await sql`select 1 from revisions where case_page_id is not null`).toHaveLength(3)
    expect((await sql<Array<{ set_id: string }>>`select set_id from case_addresses`).map((r) => r.set_id)).toEqual([SET_ID.OLL])
    expect((await sql<Array<{ set_ids: string[] }>>`select set_ids from revisions where method_id is not null`).map((r) => r.set_ids))
      .toEqual([[SET_ID.F2L, SET_ID.OLL, SET_ID.PLL, 'LSE'], [SET_ID.F2L, SET_ID.OLL, SET_ID.PLL, 'LSE']]) // in order; a set the engine doesn't have is left as it was
    // Alg analyses name the sets by id, in the order they were. A row at the current version keeps its analysis (with
    // the ids moved); a row from an older analyzer is brought fully up to date, so that nothing is left for the
    // release still serving before the deploy to reanalyze, which would write the old set names back.
    const rows = await sql<Array<{ canonical: string, analyzer_version: number, analyzer: number, ids: string[], case_ids: string[] }>>`
      select canonical, analyzer_version, (analysis->>'analyzerVersion')::int as analyzer,
             array(select s->>'id' from jsonb_array_elements(analysis->'sets') s) as ids,
             array(select s->>'caseId' from jsonb_array_elements(analysis->'sets') s) as case_ids
      from algs order by id`
    const fresh = await analyze('R U2 R′')
    if (!fresh.ok) throw new Error(fresh.error)
    const freshIds = fresh.analysis.sets.map((m) => m.id)
    const freshCases = fresh.analysis.sets.map((m) => byKey.get(`${m.id}\n${m.caseKey}`))
    expect(freshIds).not.toContain('PLL')
    expect(rows.map((r) => r.canonical)).toEqual(['R U R′', 'R U2 R′', 'R2', 'R U2'])
    expect(rows.map((r) => r.ids)).toEqual([[SET_ID.F2L, SET_ID.OLL], freshIds, [], ['LSE']]) // a set the code doesn't have is left as it was
    expect(rows.map((r) => r.case_ids)).toEqual([[f2lCase, c1], freshCases, [], ['zzzzzzzz']])
    expect(freshCases.every((id) => id !== undefined)).toBe(true)
    expect(rows.map((r) => r.analyzer_version)).toEqual([8, 8, 8, 8]) // the two that were below it are current now
    expect(rows.map((r) => r.analyzer)).toEqual([8, 8, 8, 8]) // and say so
    expect(await sql`
      select 1 from algs a, jsonb_array_elements(a.analysis->'sets') s
      where a.canonical in ('R U2 R′', 'R2') and not exists (select 1 from case_pages c where c.set_id = s->>'id' and c.case_id = s->>'caseId')`).toHaveLength(0)
    // Every alg and method has an id of its own, and the pages table has every id there is, of every kind.
    const algIds = (await sql<Array<{ page_id: string }>>`select page_id from algs`).map((r) => r.page_id)
    const methodIds = (await sql<Array<{ page_id: string }>>`select page_id from methods`).map((r) => r.page_id)
    expect([...algIds, ...methodIds].every(isPageId)).toBe(true)
    expect(new Set([...algIds, ...methodIds]).size).toBe(6)
    const kinds = await pageKinds(sql, [...algIds, ...methodIds, SET_ID.OLL, c1, f2lCase])
    expect([...kinds.values()].sort()).toEqual(['alg', 'alg', 'alg', 'alg', 'case', 'case', 'method', 'method', 'set'])
    expect((await sql<Array<{ n: number }>>`select count(*)::int as n from pages where kind = 'set'`)[0]?.n).toBe(ALG_SETS.length)
    // Every case is a page, whether or not it has a record.
    expect((await sql<Array<{ n: number }>>`select count(*)::int as n from pages where kind = 'case'`)[0]?.n).toBe(testCases().length + f2lKeys.size)
    // The foreign keys and the not-null columns are in force.
    await expect(sql`insert into set_pages (set_id) values ('NOPE')`).rejects.toThrow()
    await expect(sql`insert into methods default values`).rejects.toThrow()
    // A case's search document no longer holds its set's old id.
    // A case with no revision has no search document.
    const newTerms = (await sql<Array<{ terms: string[] }>>`select terms from search_docs where kind = 'case' order by page_id limit 1`)[0]?.terms ?? []
    expect(newTerms).not.toContain('oll')
  })

  it('stops, changing nothing, while a name or alias in the data is the id of a page', async () => {
    const other = await createTestDb(url ?? '', 'pageidsmig', '010')
    try {
      const [c1 = '', c2 = ''] = oll.map((c) => c.id)
      await other.sql`insert into case_pages (set_id, case_id) values ('OLL', ${c1})`
      await other.sql`insert into revisions (case_page_id, name, aliases, body, summary, kind) select id, 'Sune', array[${c2.toUpperCase()}], '', '', 'edit' from case_pages`
      await expect(other.sql.begin(async (tx) => {
        await tx.unsafe(read('010_page_ids.sql'))
        await companion(tx)
      })).rejects.toThrow(new RegExp(c2.toUpperCase()))
      // It was one transaction, so nothing of it stays.
      expect((await other.sql<Array<{ n: number }>>`select count(*)::int as n from information_schema.tables where table_schema = ${other.schema} and table_name = 'pages'`)[0]?.n).toBe(0)
      expect((await other.sql<Array<{ set_id: string }>>`select set_id from case_pages`)[0]?.set_id).toBe('OLL')
    } finally {
      await other.drop()
    }
  })

  it('migrates over a name that a page has since dropped, and still refuses to restore it', async () => {
    const other = await createTestDb(url ?? '', 'pageidsmig', '010')
    try {
      const [c1 = '', c2 = ''] = oll.map((c) => c.id)
      await other.sql`insert into case_pages (set_id, case_id) values ('OLL', ${c1})`
      // Named, as an id, and then renamed: the old revision is history now.
      await other.sql`insert into revisions (case_page_id, name, aliases, body, summary, kind) select id, ${c2}, '{}', '', '', 'edit' from case_pages`
      await other.sql`insert into revisions (case_page_id, name, aliases, body, summary, kind) select id, 'Sune', '{}', '', '', 'edit' from case_pages`
      const [old] = await other.sql<Array<{ id: number }>>`select min(id) as id from revisions`
      await other.sql.begin(async (tx) => {
        await tx.unsafe(read('010_page_ids.sql'))
        await companion(tx)
        await tx.unsafe(read('011_page_ids_required.sql'))
      })
      expect((await other.sql<Array<{ n: number }>>`select count(*)::int as n from pages where kind = 'case'`)[0]?.n).toBeGreaterThan(900)
      const page = await findCasePage(other.sql, SET_ID.OLL, c1)
      const latest = await latestCaseRevision(other.sql, page?.id ?? 0)
      const restored = await saveCaseRevision(other.sql, {
        setId: SET_ID.OLL, caseId: c1, baseRevisionId: latest?.id ?? 0, record: { name: c2, aliases: [], body: '' }, summary: '', kind: 'revert', restoresRevisionId: old?.id ?? 0, editor: NOBODY
      })
      expect(restored.ok).toBe(false)
    } finally {
      await other.drop()
    }
  })
})
