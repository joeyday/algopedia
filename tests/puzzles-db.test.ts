// Puzzles in the database: their pages and names, the methods that belong to them, and migration 012 over the methods
// that were there before. Like the search tests, these run only when SEARCH_TEST_DATABASE_URL names a database to
// build a throwaway schema in, which is dropped afterwards.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SET_ID, SET_PUZZLE_ID } from '../src/lib/analyzer/sets'
import { isPageId } from '../src/lib/page-ids'
import { currentMethods, findMethod, saveMethodRevision } from '../src/lib/server/methods'
import { findPageById, pageKinds } from '../src/lib/server/page-ids'
import { assignPageId } from '../src/lib/server/page-ids'
import { currentPuzzles, findPuzzle, puzzleForSegment, savePuzzleRevision, setsPuzzle } from '../src/lib/server/puzzles'
import { directTarget, search } from '../src/lib/server/search'
import { parseQuery } from '../src/lib/search-query'
import { createTestDb, seedSetsPuzzle, type TestDb } from './test-db'

const url = process.env.SEARCH_TEST_DATABASE_URL
const NOBODY = { ipHash: null, prefixHash: null }

describe.skipIf(url === undefined)('puzzles', () => {
  let db: TestDb

  beforeAll(async () => {
    if (url === undefined) return
    db = await createTestDb(url, 'puzzles')
  }, 60_000)

  beforeEach(async () => {
    await db.sql`truncate revisions, methods, puzzles, search_docs, pages restart identity cascade`
    await seedSetsPuzzle(db.sql)
  })

  afterAll(async () => {
    if (url === undefined) return
    await db.drop()
  }, 60_000)

  const make = async (name: string, aliases: string[] = []): Promise<number> => {
    const r = await savePuzzleRevision(db.sql, { baseRevisionId: 0, record: { name, aliases, body: '' }, summary: '', kind: 'create', editor: NOBODY })
    if (!r.ok) throw new Error(JSON.stringify(r))
    return r.puzzleId
  }
  const method = async (puzzleId: number, name: string, aliases: string[] = [], setIds: string[] = []): ReturnType<typeof saveMethodRevision> =>
    await saveMethodRevision(db.sql, { baseRevisionId: 0, record: { puzzleId, name, aliases, setIds, body: '' }, summary: '', kind: 'create', editor: NOBODY })

  it('has the 3×3×3 the migration made, with the id the code names', async () => {
    const puzzle = await setsPuzzle(db.sql)
    expect(puzzle).toMatchObject({ pageId: SET_PUZZLE_ID, name: '3×3×3', aliases: [] })
    expect((await pageKinds(db.sql, [SET_PUZZLE_ID])).get(SET_PUZZLE_ID)).toBe('puzzle')
  })

  describe('pages', () => {
    it('are created with a page id, keep it through renames, and are found by it', async () => {
      const id = await make('Pyraminx')
      const [puzzle] = (await currentPuzzles(db.sql)).filter((p) => p.id === id)
      expect(isPageId(puzzle?.pageId ?? '')).toBe(true)
      expect(await findPageById(db.sql, puzzle?.pageId ?? '')).toEqual({ kind: 'puzzle', id: puzzle?.pageId })
      const renamed = await savePuzzleRevision(db.sql, { puzzleId: id, baseRevisionId: puzzle?.revisionId ?? 0, record: { name: 'Pyramid', aliases: ['Pyraminx'], body: 'x' }, summary: '', kind: 'edit', editor: NOBODY })
      expect(renamed.ok).toBe(true)
      expect((await currentPuzzles(db.sql)).find((p) => p.id === id)).toMatchObject({ pageId: puzzle?.pageId, name: 'Pyramid' })
      expect((await puzzleForSegment(db.sql, puzzle?.pageId ?? ''))?.byId).toBe(true)
    })

    it('refuse a stale edit and an unchanged one', async () => {
      const id = await make('Skewb')
      const [puzzle] = (await currentPuzzles(db.sql)).filter((p) => p.id === id)
      const record = { name: 'Skewb', aliases: [], body: 'changed' }
      expect(await savePuzzleRevision(db.sql, { puzzleId: id, baseRevisionId: 0, record, summary: '', kind: 'edit', editor: NOBODY })).toMatchObject({ ok: false, reason: 'conflict' })
      expect(await savePuzzleRevision(db.sql, { puzzleId: id, baseRevisionId: puzzle?.revisionId ?? 0, record: { ...record, body: '' }, summary: '', kind: 'edit', editor: NOBODY })).toMatchObject({ ok: false, reason: 'unchanged' })
    })

    it('have names unique across puzzles, aliases included, with a × and an x the same', async () => {
      await make('4×4×4', ['Revenge'])
      for (const record of [{ name: '4x4x4', aliases: [] }, { name: 'Other', aliases: ['revenge'] }, { name: 'revenge', aliases: [] }]) {
        expect(await savePuzzleRevision(db.sql, { baseRevisionId: 0, record: { ...record, body: '' }, summary: '', kind: 'create', editor: NOBODY }), record.name).toMatchObject({ ok: false, reason: 'nameTaken' })
      }
      expect((await currentPuzzles(db.sql)).length).toBe(2) // the 3×3×3 and this one
    })

    it('refuse a name that is a page id, and a page id that is a name', async () => {
      const refused = await savePuzzleRevision(db.sql, { baseRevisionId: 0, record: { name: SET_PUZZLE_ID.toUpperCase(), aliases: [], body: '' }, summary: '', kind: 'create', editor: NOBODY })
      expect(refused).toMatchObject({ ok: false, reason: 'idTaken', id: SET_PUZZLE_ID })
      const named = await make('abcd1234')
      expect(named).toBeGreaterThan(0)
    })

    it('read an 8-character name as a name when no puzzle has that id', async () => {
      const id = await make('abcd1234')
      expect((await puzzleForSegment(db.sql, 'abcd1234'))).toMatchObject({ byId: false, found: { kind: 'current', puzzle: { id } } })
      await make('10×10×10')
      expect((await puzzleForSegment(db.sql, '10x10x10'))?.found.puzzle.name).toBe('10×10×10')
      expect((await puzzleForSegment(db.sql, 'pyraminx'))).toBeUndefined()
      await make('Pyraminx')
      expect((await puzzleForSegment(db.sql, 'pyraminx'))?.found).toMatchObject({ kind: 'current', puzzle: { name: 'Pyraminx' } })
      expect((await puzzleForSegment(db.sql, SET_PUZZLE_ID))?.byId).toBe(true)
    })

    it('lead from a name, an alias or a name they had to the page', async () => {
      const id = await make('4×4×4', ['Revenge'])
      const [puzzle] = (await currentPuzzles(db.sql)).filter((p) => p.id === id)
      expect(await findPuzzle(db.sql, '4x4x4')).toMatchObject({ kind: 'current' })
      expect(await findPuzzle(db.sql, 'revenge')).toMatchObject({ kind: 'alias', via: 'Revenge' })
      await savePuzzleRevision(db.sql, { puzzleId: id, baseRevisionId: puzzle?.revisionId ?? 0, record: { name: 'Master', aliases: [], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
      expect(await findPuzzle(db.sql, '4x4x4')).toMatchObject({ kind: 'renamed', via: '4×4×4', puzzle: { name: 'Master' } })
      expect(await findPuzzle(db.sql, 'Revenge')).toMatchObject({ kind: 'renamed' })
      expect(await findPuzzle(db.sql, 'Nothing')).toBeUndefined()
      // Taken by another puzzle since, an old name is theirs.
      await make('4×4×4')
      expect(await findPuzzle(db.sql, '4x4x4')).toMatchObject({ kind: 'current' })
    })
  })

  describe('names and ids that look alike across × and x', () => {
    it('refuse a × name whose x spelling is a page id', async () => {
      await db.sql`insert into pages (id, kind) values ('10x10x10', 'alg')`
      expect(await savePuzzleRevision(db.sql, { baseRevisionId: 0, record: { name: '10×10×10', aliases: [], body: '' }, summary: '', kind: 'create', editor: NOBODY }))
        .toMatchObject({ ok: false, reason: 'idTaken', id: '10x10x10' })
      expect(await savePuzzleRevision(db.sql, { baseRevisionId: 0, record: { name: 'Big', aliases: ['10X10X10'], body: '' }, summary: '', kind: 'create', editor: NOBODY }))
        .toMatchObject({ ok: false, reason: 'idTaken' })
    })

    it('assign no id that a × name spells with an x', async () => {
      await make('10×10×10')
      const ids = ['10x10x10', '10x10x10', 'fresh123']
      expect(await assignPageId(db.sql, 'alg', () => ids.shift() ?? 'fresh999')).toBe('fresh123')
    })
  })

  describe('methods', () => {
    it('belong to one puzzle, part of their revision, with names unique within it', async () => {
      const four = await make('4×4×4')
      const five = await make('5×5×5')
      const a = await method(four, 'Yau', ['Yau method'])
      const b = await method(five, 'Yau', ['Yau method'])
      expect(a.ok && b.ok).toBe(true)
      expect(await method(five, 'yau')).toMatchObject({ ok: false, reason: 'nameTaken' })
      expect(await method(four, 'Other', ['YAU METHOD'])).toMatchObject({ ok: false, reason: 'nameTaken' })
      const methods = await currentMethods(db.sql)
      expect(methods.map((m) => [m.name, m.puzzleId])).toEqual([['Yau', four], ['Yau', five]])
      expect(await findMethod(db.sql, four, 'yau')).toMatchObject({ kind: 'current', method: { puzzleId: four } })
      expect(await findMethod(db.sql, five, 'Yau method')).toMatchObject({ kind: 'alias', method: { puzzleId: five } })
      expect(await findMethod(db.sql, await setsPuzzle(db.sql).then((p) => p.id), 'Yau')).toBeUndefined()
    })

    it('keep a path that leads to them after they move, and give the name up to the puzzle they left', async () => {
      const four = await make('4×4×4')
      const five = await make('5×5×5')
      const made = await method(four, 'Yau')
      if (!made.ok) throw new Error(JSON.stringify(made))
      const moved = await saveMethodRevision(db.sql, { methodId: made.methodId, baseRevisionId: made.id, record: { puzzleId: five, name: 'Yau', aliases: [], setIds: [], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
      expect(moved).toMatchObject({ ok: true })
      expect(await findMethod(db.sql, four, 'Yau')).toMatchObject({ kind: 'renamed', method: { puzzleId: five } })
      expect(await findMethod(db.sql, five, 'Yau')).toMatchObject({ kind: 'current' })
      // Another method of the puzzle it left may take the name, and then it's theirs.
      expect(await method(four, 'Yau')).toMatchObject({ ok: true })
      expect(await findMethod(db.sql, four, 'Yau')).toMatchObject({ kind: 'current', method: { puzzleId: four } })
    })

    it('can move onto a puzzle only if their names are free there', async () => {
      const four = await make('4×4×4')
      const five = await make('5×5×5')
      const a = await method(four, 'Yau')
      await method(five, 'Yau')
      if (!a.ok) throw new Error(JSON.stringify(a))
      expect(await saveMethodRevision(db.sql, { methodId: a.methodId, baseRevisionId: a.id, record: { puzzleId: five, name: 'Yau', aliases: [], setIds: [], body: '' }, summary: '', kind: 'edit', editor: NOBODY })).toMatchObject({ ok: false, reason: 'nameTaken' })
    })

    it('are found by their id under their puzzle\'s', async () => {
      const four = await make('4×4×4')
      await method(four, 'Yau')
      const [m] = await currentMethods(db.sql)
      const [puzzle] = (await currentPuzzles(db.sql)).filter((p) => p.id === four)
      expect(await findPageById(db.sql, m?.pageId ?? '')).toEqual({ kind: 'method', id: m?.pageId, puzzleId: puzzle?.pageId })
    })
  })

  describe('search', () => {
    it('finds puzzles by name, alias and text, and goes straight to one named exactly', async () => {
      await make('Square-1', ['Sq-1'])
      expect((await search(db.sql, 'Sq-1')).puzzles.hits.map((p) => p.name)).toEqual(['Square-1'])
      expect((await search(db.sql, '3x3x3')).puzzles.hits.map((p) => p.name)).toEqual(['3×3×3'])
      expect((await search(db.sql, '3X3X3')).puzzles.hits.map((p) => p.name)).toEqual(['3×3×3'])
      expect(await directTarget(db.sql, parseQuery('3X3X3'))).toEqual({ kind: 'puzzle', name: '3×3×3' })
      expect(await directTarget(db.sql, parseQuery('square-1'))).toEqual({ kind: 'puzzle', name: 'Square-1' })
    })

    it('lists the same-named methods of two puzzles apart, as it does same-named cases', async () => {
      const four = await make('4×4×4')
      const five = await make('5×5×5')
      await method(four, 'Yau')
      await method(five, 'Yau')
      expect(await directTarget(db.sql, parseQuery('Yau'))).toBeUndefined()
      expect((await search(db.sql, 'Yau')).methods.hits.map((m) => m.puzzleId).sort()).toEqual([four, five].sort())
    })
  })

  describe('migration 012', () => {
    let old: TestDb

    beforeAll(async () => {
      if (url === undefined) return
      old = await createTestDb(url, 'puzzlesmig', '012')
    }, 60_000)

    afterAll(async () => {
      if (url === undefined) return
      await old.drop()
    }, 60_000)

    it('makes the 3×3×3 and puts every method that exists on it, history included', async () => {
      const sql = old.sql
      await sql`insert into pages (id, kind) values ('mmmmmmm1', 'method'), ('mmmmmmm2', 'method')`
      await sql`insert into methods (page_id) values ('mmmmmmm1'), ('mmmmmmm2')`
      await sql`
        insert into revisions (method_id, name, aliases, set_ids, body, summary, kind)
        select id, 'CFOP', '{Fridrich}', ${[SET_ID.F2L, SET_ID.OLL]}::text[], 'one', '', 'create' from methods where page_id = 'mmmmmmm1'`
      await sql`
        insert into revisions (method_id, name, aliases, set_ids, body, summary, kind)
        select id, 'CFOP', '{Fridrich}', ${[SET_ID.F2L, SET_ID.OLL, SET_ID.PLL]}::text[], 'two', '', 'edit' from methods where page_id = 'mmmmmmm1'`
      await sql`
        insert into revisions (method_id, name, aliases, set_ids, body, summary, kind)
        select id, 'Roux', '{}', '{}', '', '', 'create' from methods where page_id = 'mmmmmmm2'`
      await sql.unsafe(readFileSync(new URL('../db/migrations/012_puzzles.sql', import.meta.url), 'utf8'))
      expect(await sql`select page_id from puzzles`).toEqual([{ page_id: SET_PUZZLE_ID }])
      expect(await sql`select kind from pages where id = ${SET_PUZZLE_ID}`).toEqual([{ kind: 'puzzle' }])
      expect(await sql`select name, aliases, kind from revisions where puzzle_id is not null`).toEqual([{ name: '3×3×3', aliases: [], kind: 'create' }])
      expect(await sql`select count(*)::int as n from revisions where method_id is not null and method_puzzle_id = (select id from puzzles where page_id = ${SET_PUZZLE_ID})`).toEqual([{ n: 3 }])
      expect(await sql`select count(*)::int as n from revisions where method_id is not null and method_puzzle_id is null`).toEqual([{ n: 0 }])
      // The search documents of methods are as they were, and the puzzle has one.
      expect(await sql`select kind, names from search_docs order by kind, page_id`).toMatchObject([
        { kind: 'method', names: ['cfop', 'fridrich'] },
        { kind: 'method', names: ['roux'] },
        { kind: 'puzzle', names: [expect.any(String)] }
      ])
    })

    it('refuses a revision that is on two pages, or a method with no puzzle', async () => {
      const sql = old.sql
      await expect(sql`insert into revisions (method_id, name, aliases, set_ids, body, summary, kind) select id, 'X', '{}', '{}', '', '', 'create' from methods limit 1`).rejects.toThrow()
      await expect(sql`insert into revisions (puzzle_id, method_puzzle_id, name, aliases, body, summary, kind) select id, id, 'X', '{}', '', '', 'create' from puzzles`).rejects.toThrow()
    })
  })
})
