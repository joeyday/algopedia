import { readdirSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyzer'
import { parseQuery, words } from '../src/lib/search-query'
import { connect } from '../src/lib/server/pg'
import { createAlg, saveRevision } from '../src/lib/server/algs'
import { saveCaseRevision } from '../src/lib/server/case-pages'
import { saveSetRevision } from '../src/lib/server/set-pages'
import { saveMethodRevision } from '../src/lib/server/methods'
import { directTarget, search } from '../src/lib/server/search'

describe('reading a query', () => {
  it('splits keywords, ignoring case and accents', () => {
    expect(parseQuery('T-perm').keywords).toEqual(['t', 'perm'])
    expect(parseQuery('  Sune ').keywords).toEqual(['sune'])
    expect(parseQuery('Zamboní CAFÉ Ørsted').keywords).toEqual(['zamboni', 'cafe', 'ørsted'])
    expect(parseQuery('OLL 27').keywords).toEqual(['oll', '27'])
  })

  it('keeps short words and move letters', () => {
    expect(parseQuery('R U').keywords).toEqual(['r', 'u'])
    expect(parseQuery('F2 a the of').keywords).toEqual(['f2', 'a', 'the', 'of'])
  })

  it('treats every kind of prime as an apostrophe, and keeps it on moves', () => {
    expect(parseQuery("R' R′ R’").keywords).toEqual(["r'"])
    expect(words("U′ 'quoted' don't")).toEqual(["u'", "quoted'", "don't"])
  })

  it('drops repeated keywords and caps their number', () => {
    expect(parseQuery('R R r').keywords).toEqual(['r'])
    expect(parseQuery(Array.from({ length: 50 }, (_, i) => `w${i}`).join(' ')).keywords).toHaveLength(12)
  })

  it('reads a quoted run as a canonical sequence', () => {
    expect(parseQuery('"R U R\' U\'"').sequences).toEqual(['R U R′ U′'])
    expect(parseQuery('"R U R′ U′"').sequences).toEqual(['R U R′ U′'])
    expect(parseQuery('“R U R’ U’”').sequences).toEqual(['R U R′ U′'])
    expect(parseQuery('"R U R\' U\'"').keywords).toEqual([])
  })

  it('keeps the case of moves in a quoted sequence', () => {
    expect(parseQuery('"r U R\' U\'"').sequences).toEqual(['Rw U R′ U′'])
    expect(parseQuery('"R U"').sequences).not.toEqual(parseQuery('"r U"').sequences)
  })

  it('allows keywords next to a sequence, and a quoted non-alg falls back to keywords', () => {
    const q = parseQuery('Sune "R U R\'" fast')
    expect(q.keywords).toEqual(['sune', 'fast'])
    expect(q.sequences).toEqual(['R U R′'])
    expect(parseQuery('"hello there"')).toMatchObject({ keywords: ['hello', 'there'], sequences: [] })
  })

  it('copes with odd input', () => {
    expect(parseQuery('')).toEqual({ text: '', keywords: [], sequences: [] })
    expect(parseQuery('   "')).toMatchObject({ keywords: [], sequences: [] })
    expect(parseQuery('"').keywords).toEqual([])
    expect(parseQuery('x'.repeat(1000)).text).toHaveLength(200)
  })
})

// The search itself needs Postgres: it runs in a throwaway schema of the dev
// database (the migrations applied afresh), so nothing real is touched. Skipped
// when DATABASE_URL_DIRECT isn't set, as in CI.
try { process.loadEnvFile('.env') } catch { /* no .env: the database tests skip */ }
const url = process.env.DATABASE_URL_DIRECT
const NOBODY = { ipHash: null, prefixHash: null }

describe.skipIf(url === undefined)('search', () => {
  const schema = `test_search_${randomBytes(4).toString('hex')}`
  let sql: postgres.Sql<{ bigint: number }>

  const found = async (q: string): Promise<{ cases: string[], methods: string[], algs: string[], sets: string[] }> => {
    const r = await search(sql, q)
    return {
      sets: r.sets.hits.map((s) => s.id),
      cases: r.cases.hits.map((c) => `${c.setId}/${c.caseId}`),
      methods: r.methods.hits.map((m) => m.name),
      algs: r.algs.hits.map((a) => a.canonical)
    }
  }
  const addAlg = async (text: string): Promise<{ id: number, canonical: string }> => {
    const r = await analyze(text)
    if (!r.ok) throw new Error(r.error)
    return (await createAlg(sql, r.analysis, NOBODY)).alg
  }
  const saveCase = async (setId: string, caseId: string, base: number, name: string | null, aliases: string[], body: string): Promise<number> => {
    const r = await saveCaseRevision(sql, { setId, caseId, baseRevisionId: base, record: { name, aliases, body }, summary: '', kind: 'edit', editor: NOBODY })
    if (!r.ok) throw new Error(JSON.stringify(r))
    return r.id
  }

  beforeAll(async () => {
    if (url === undefined) return
    sql = connect(url, { max: 1 })
    await sql.unsafe('create extension if not exists unaccent')
    await sql.unsafe(`create schema ${schema}`)
    await sql.unsafe(`set search_path = ${schema}, public`)
    const dir = new URL('../db/migrations/', import.meta.url)
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) await sql.unsafe(readFileSync(new URL(f, dir), 'utf8'))
  }, 120_000)

  afterAll(async () => {
    if (url === undefined) return
    await sql.unsafe(`drop schema ${schema} cascade`)
    await sql.end()
  }, 60_000)

  it('finds a case by name, alias and description, ignoring case, accents and stop words', async () => {
    const tperm = await saveCase('PLL', 'p1', 0, 'T-perm', ['Tperm', 'Café turn'], 'The most common PLL, a swap of two corners and two edges.')
    expect(tperm).toBeGreaterThan(0)
    for (const q of ['T-perm', 't perm', 'T PERM', 'Tperm', 'cafe', 'CAFÉ turn', 'the', 'a of', 'swap corners']) {
      expect((await found(q)).cases, q).toEqual(['PLL/p1'])
    }
    expect((await found('swap blah')).cases).toEqual([])
    expect((await found('PLL p1')).cases).toEqual(['PLL/p1']) // by set and case id
    expect((await found('OLL')).cases).toEqual([])
  })

  it('puts name hits before description hits', async () => {
    await saveCase('PLL', 'p2', 0, 'Y-perm', [], 'Looks like a T-perm with a twist.')
    expect((await found('T-perm')).cases).toEqual(['PLL/p1', 'PLL/p2'])
    expect((await found('Y-perm')).cases).toEqual(['PLL/p2'])
  })

  it('finds algs by moves anywhere, including short move tokens', async () => {
    const sune = await addAlg("R U R' U R U2 R'")
    const sexy = await addAlg("R U R' U'")
    const fs = await addAlg("F2 R2 U' R U R'")
    expect((await found('U2')).algs).toEqual([sune.canonical])
    expect((await found('F2')).algs).toEqual([fs.canonical])
    expect((await found('R U')).algs.sort()).toEqual([sexy.canonical, sune.canonical, fs.canonical].sort())
    expect((await found("U'")).algs.sort()).toEqual([sexy.canonical, fs.canonical].sort())
    expect((await found('U′ U2')).algs).toEqual([])
    expect((await found('f2')).algs).toEqual([fs.canonical]) // ignoring case
  })

  it('finds an exact run of moves in a quoted sequence, case-sensitively', async () => {
    const sexy = await addAlg("R U R' U'")
    const wide = await addAlg("r U R' U'")
    const sune = await addAlg("R U R' U R U2 R'")
    const hits = async (q: string): Promise<string[]> => (await found(q)).algs.sort()
    expect(await hits('"R U R\' U\'"')).toEqual([sexy.canonical].sort())
    expect(await hits('"R U R′ U′"')).toEqual(await hits('"R U R\' U\'"'))
    expect(await hits('"r U R\' U\'"')).toEqual([wide.canonical])
    const fs = await addAlg("F2 R2 U' R U R'")
    expect(await hits('"R U R\'"')).toEqual([sexy.canonical, sune.canonical, fs.canonical].sort())
    expect(await hits('"U R U2"')).toEqual([sune.canonical])
    expect(await hits('"R R"')).toEqual([]) // in order and adjacent
    expect(await hits('"U R"')).toEqual([sune.canonical]) // not just any U and R
    expect((await found('"R U R\' U\'"')).cases).toEqual([]) // a sequence finds only algs
  })

  it('mixes a quoted sequence with keywords, and finds an alg by its description', async () => {
    const sexy = await addAlg("R U R' U'")
    const wide = await addAlg("r U R' U'")
    expect((await found('"U R\'" sexy')).algs).toEqual([])
    const [row] = await sql<Array<{ id: number }>>`select id from revisions where alg_id = ${sexy.id}`
    const r = await saveRevision(sql, { algId: sexy.id, baseRevisionId: row?.id ?? 0, body: 'Also called the sexy move.', summary: '', kind: 'edit', editor: NOBODY })
    expect(r.ok).toBe(true)
    expect((await found('sexy')).algs).toEqual([sexy.canonical])
    expect((await found('"U R\'" sexy')).algs).toEqual([sexy.canonical])
    expect((await found('"r U R\'" sexy')).algs).toEqual([])
    expect((await found('"r U R\'"')).algs).toEqual([wide.canonical])
  })

  it('keeps the index current as pages are edited', async () => {
    const id1 = await saveCase('OLL', 'o1', 0, 'Sune', ['OLL 27'], 'Zamboni-less.')
    expect((await found('sune')).cases).toEqual(['OLL/o1'])
    const id2 = await saveCase('OLL', 'o1', id1, 'Anti-Sune', [], 'Now with a new description.')
    expect((await found('sune')).cases).toEqual(['OLL/o1'])
    expect((await found('27')).cases).toEqual([]) // the old alias is gone
    expect((await found('zamboni')).cases).toEqual([])
    expect((await found('description')).cases).toEqual(['OLL/o1'])
    expect((await found('anti')).cases).toEqual(['OLL/o1'])
    await saveCase('OLL', 'o1', id2, null, [], '')
    expect((await found('anti')).cases).toEqual([])
    expect((await found('OLL o1')).cases).toEqual(['OLL/o1']) // still there by its ids
  })

  it('finds methods and sets by name, alias and description', async () => {
    const m = await saveMethodRevision(sql, { baseRevisionId: 0, record: { name: 'Fridrichish', aliases: ['Jessica Fridrich’s method'], setIds: ['F2L', 'OLL'], body: 'The most popular speedsolving method.' }, summary: '', kind: 'create', editor: NOBODY })
    expect(m.ok).toBe(true)
    expect((await found('fridrichish')).methods).toEqual(['Fridrichish'])
    expect((await found('jessica')).methods).toEqual(['Fridrichish'])
    expect((await found('popular speedsolving')).methods).toEqual(['Fridrichish'])
    if (m.ok) {
      const edited = await saveMethodRevision(sql, { methodId: m.methodId, baseRevisionId: m.id, record: { name: 'Renamed', aliases: [], setIds: ['F2L'], body: '' }, summary: '', kind: 'edit', editor: NOBODY })
      expect(edited.ok).toBe(true)
    }
    expect((await found('fridrichish')).methods).toEqual([])
    expect((await found('renamed')).methods).toEqual(['Renamed'])

    // Sets are matched even with no record, by id, name and the site's own description.
    expect((await found('OLL')).sets).toEqual(['OLL', 'EOLL', 'OCLL']) // its own name first, then sets whose descriptions say OLL
    expect((await found('last layer')).sets).toContain('PLL')
    const s = await saveSetRevision(sql, { setId: 'PLL', baseRevisionId: 0, record: { name: 'Permutation of the Last Layer', aliases: ['Perms'], body: 'Twenty-one cases.' }, summary: '', kind: 'edit', editor: NOBODY })
    expect(s.ok).toBe(true)
    expect((await found('perms')).sets).toEqual(['PLL'])
    expect((await found('twenty one')).sets).toEqual(['PLL'])
  })

  it('goes straight to a page only when a name or alias is exactly one page', async () => {
    const target = async (q: string): Promise<unknown> => await directTarget(sql, parseQuery(q))
    expect(await target('t-perm')).toEqual({ kind: 'case', setId: 'PLL', caseId: 'p1' })
    expect(await target('T-PERM')).toEqual({ kind: 'case', setId: 'PLL', caseId: 'p1' })
    expect(await target('T PERM')).toBeUndefined() // a different name, though keyword search finds it
    expect(await target('café   TURN')).toEqual({ kind: 'case', setId: 'PLL', caseId: 'p1' })
    expect(await target('Renamed')).toEqual({ kind: 'method', name: 'Renamed' })
    expect(await target('perms')).toEqual({ kind: 'set', id: 'PLL' })
    expect(await target('Permutation of the Last Layer')).toEqual({ kind: 'set', id: 'PLL' })
    expect(await target('perm')).toBeUndefined() // a word of a name isn't the name
    expect(await target('T-perm "R U"')).toBeUndefined()
    expect(await target('"T-perm"')).toBeUndefined()
    expect(await target('')).toBeUndefined()
    // Two pages with the one name: no redirect.
    await saveCase('COLL', 'c1', 0, 'Shared', [], '')
    expect(await target('Shared')).toEqual({ kind: 'case', setId: 'COLL', caseId: 'c1' })
    await saveCase('ZBLL', 'z1', 0, 'Shared', [], '')
    expect(await target('Shared')).toBeUndefined()
    expect((await found('shared')).cases.sort()).toEqual(['COLL/c1', 'ZBLL/z1'])
  })

  it('has nothing for an empty or unmatched query', async () => {
    expect(await found('')).toEqual({ sets: [], cases: [], methods: [], algs: [] })
    expect(await found('zzzqqq')).toEqual({ sets: [], cases: [], methods: [], algs: [] })
  })
})
