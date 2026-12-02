import { readdirSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyzer'
import { enumerateCases } from '../src/lib/analyzer/cases'
import { parseQuery } from '../src/lib/search-query'
import { connect } from '../src/lib/server/pg'
import { createAlg, saveRevision } from '../src/lib/server/algs'
import { saveCaseRevision } from '../src/lib/server/case-pages'
import { saveSetRevision } from '../src/lib/server/set-pages'
import { saveMethodRevision } from '../src/lib/server/methods'
import { directTarget, search } from '../src/lib/server/search'
import { existingCases } from '../src/lib/server/cases'

describe('reading a query', () => {
  it('leaves the words to Postgres, as typed', () => {
    expect(parseQuery('  T-perm ')).toEqual({ text: 'T-perm', rest: 'T-perm', sequences: [] })
    expect(parseQuery('Zamboní  CAFÉ').rest).toBe('Zamboní CAFÉ')
    expect(parseQuery("R U F2 R' the a").rest).toBe("R U F2 R' the a") // nothing dropped, short moves kept
  })

  it('reads a quoted run as a canonical sequence', () => {
    expect(parseQuery('"R U R\' U\'"').sequences).toEqual(['R U R′ U′'])
    expect(parseQuery('"R U R′ U′"').sequences).toEqual(['R U R′ U′'])
    expect(parseQuery('“R U R’ U’”').sequences).toEqual(['R U R′ U′'])
    expect(parseQuery('"R U R\' U\'"').rest).toBe('')
  })

  it('keeps the case of moves in a quoted sequence', () => {
    expect(parseQuery('"r U R\' U\'"').sequences).toEqual(['Rw U R′ U′'])
    expect(parseQuery('"R U"').sequences).not.toEqual(parseQuery('"r U"').sequences)
  })

  it('drops a closing rotation typed in brackets, but keeps rotations in a plain fragment', () => {
    expect(parseQuery('"y L\' U L [x]"').sequences).toEqual(['y L′ U L'])
    expect(parseQuery('"y L\' U L [y\']"').sequences).toEqual(['y L′ U L'])
    expect(parseQuery('"x R U"').sequences).toEqual(['x R U'])
    expect(parseQuery('"R U y"').sequences).toEqual(['R U y'])
  })

  it('allows keywords next to a sequence, and a quoted non-alg falls back to keywords', () => {
    const q = parseQuery('Sune "R U R\'" fast')
    expect(q.rest).toBe('Sune fast')
    expect(q.sequences).toEqual(['R U R′'])
    expect(parseQuery('"hello there"')).toMatchObject({ rest: 'hello there', sequences: [] })
  })

  it('refuses a quoted run that expands to too many moves, without expanding it', () => {
    const start = Date.now()
    for (const q of ['"((R U)99999)99999"', '"[(R U)9999999: (R U)9999999]"', '"(((R)99)99)99"', '"((R U)99)99"']) {
      expect(parseQuery(q).sequences, q).toEqual([])
    }
    expect(parseQuery('"(R U R\' U\')3"').sequences).toEqual(['R U R′ U′ R U R′ U′ R U R′ U′'.replace(/'/g, '′')])
    expect(Date.now() - start).toBeLessThan(1000)
  })

  it('strips control characters, NUL included', () => {
    expect(parseQuery('a\u0000b')).toMatchObject({ text: 'a b', rest: 'a b' })
    expect(parseQuery('\u0000').text).toBe('')
    expect(parseQuery('"R\u0000U"').sequences).toEqual(['R U'])
  })

  it('copes with odd input', () => {
    expect(parseQuery('')).toEqual({ text: '', rest: '', sequences: [] })
    expect(parseQuery('   "')).toMatchObject({ rest: '', sequences: [] })
    expect(parseQuery('x'.repeat(1000)).text).toHaveLength(200)
  })
})

// The search itself needs Postgres, so those tests run only when
// SEARCH_TEST_DATABASE_URL names a database to build a throwaway schema in (the
// migrations applied afresh, then the schema dropped); a plain `npm test` never
// touches a shared database. Every connection of the suite has its search_path
// pinned to that schema, so even after a reconnect nothing reaches real tables.
// Schemas left by a crashed run are dropped, once they're an hour old, by the next.
const url = process.env.SEARCH_TEST_DATABASE_URL
const NOBODY = { ipHash: null, prefixHash: null }

/** The ids of the cases the engine lists for a set, most likely first. */
const caseIds = (setId: 'PLL' | 'OLL' | 'COLL' | 'ZBLL'): string[] => (enumerateCases(setId)?.cases ?? []).map((c) => c.id)

describe.skipIf(url === undefined)('search', () => {
  const stamp = Date.now()
  const schema = `test_search_${stamp}_${randomBytes(3).toString('hex')}`
  const [P1 = '', P2 = '', P3 = '', , , P6 = ''] = caseIds('PLL')
  const [O1 = ''] = caseIds('OLL')
  const [C1 = '', C2 = ''] = caseIds('COLL')
  const [Z1 = '', Z2 = ''] = caseIds('ZBLL')
  let admin: postgres.Sql<{ bigint: number }>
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
  const docCount = async (): Promise<number> => (await sql<Array<{ n: number }>>`select count(*)::int as n from search_docs`)[0]?.n ?? -1
  const none = { sets: [], cases: [], methods: [], algs: [] }

  beforeAll(async () => {
    if (url === undefined) return
    admin = connect(url, { max: 1 })
    // Leftovers of crashed runs: only this suite's schemas, and only old ones.
    const old = await admin<Array<{ schema_name: string }>>`select schema_name from information_schema.schemata where schema_name like 'test\_search\_%'`
    for (const { schema_name: name } of old) {
      if (Number(name.split('_')[2]) < stamp - 3_600_000) await admin.unsafe(`drop schema "${name}" cascade`)
    }
    await admin.unsafe(`create schema ${schema}`)
    sql = connect(url, { max: 1, searchPath: `${schema},public` })
    const dir = new URL('../db/migrations/', import.meta.url)
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) await sql.unsafe(readFileSync(new URL(f, dir), 'utf8'))
  }, 120_000)

  afterAll(async () => {
    if (url === undefined) return
    await sql.end()
    await admin.unsafe(`drop schema if exists ${schema} cascade`)
    await admin.end()
  }, 60_000)

  it('keeps every connection in its own schema, even after a reconnect', async () => {
    const schemaNow = async (): Promise<string | null> => (await sql<Array<{ s: string | null }>>`select current_schema() as s`)[0]?.s ?? null
    expect(await schemaNow()).toBe(schema)
    const [me] = await sql<Array<{ pid: number }>>`select pg_backend_pid() as pid`
    await admin`select pg_terminate_backend(${me?.pid ?? 0})`
    await new Promise((resolve) => setTimeout(resolve, 300))
    let now: string | null = null
    for (let i = 0; i < 5 && now !== schema; i++) now = await schemaNow().catch(() => null)
    expect(now).toBe(schema)
  })

  it('finds a case by name, alias and description, ignoring case, accents and stop words', async () => {
    expect(await saveCase('PLL', P1, 0, 'T-perm', ['Tperm', 'Café turn'], 'The most common PLL, a swap of two corners and two edges.')).toBeGreaterThan(0)
    for (const q of ['T-perm', 't perm', 'T PERM', 'Tperm', 'cafe', 'CAFÉ turn', 'the', 'a of', 'swap corners']) {
      expect((await found(q)).cases, q).toEqual([`PLL/${P1}`])
    }
    expect((await found('swap blah')).cases).toEqual([])
    expect((await found(`PLL ${P1}`)).cases).toEqual([`PLL/${P1}`]) // by set and case id
    expect((await found('OLL')).cases).toEqual([])
  })

  it('splits and folds the query with the same SQL as the index, whatever the characters', async () => {
    await saveCase('PLL', P2, 0, 'Sigma ΟΣ', [], 'A snowman a☃b and Ørsted’s Ǻngström.')
    for (const q of ['ΟΣ', 'a☃b', "ORSTED'S", 'angstrom', 'snowman']) expect((await found(q)).cases, q).toEqual([`PLL/${P2}`])
  })

  it('puts name hits before description hits', async () => {
    await saveCase('PLL', P3, 0, 'Y-perm', [], 'Looks like a T-perm with a twist.')
    expect((await found('T-perm')).cases).toEqual([`PLL/${P1}`, `PLL/${P3}`])
    expect((await found('Y-perm')).cases).toEqual([`PLL/${P3}`])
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
    const fs = await addAlg("F2 R2 U' R U R'")
    const hits = async (q: string): Promise<string[]> => (await found(q)).algs.sort()
    expect(await hits('"R U R\' U\'"')).toEqual([sexy.canonical])
    expect(await hits('"R U R′ U′"')).toEqual(await hits('"R U R\' U\'"'))
    expect(await hits('"r U R\' U\'"')).toEqual([wide.canonical])
    expect(await hits('"R U R\'"')).toEqual([sexy.canonical, sune.canonical, fs.canonical].sort())
    expect(await hits('"U R U2"')).toEqual([sune.canonical])
    expect(await hits('"R R"')).toEqual([]) // in order and adjacent
    expect(await hits('"U R"')).toEqual([sune.canonical]) // not just any U and R
    expect((await found('"R U R\' U\'"')).cases).toEqual([]) // a sequence finds only algs
  })

  it('finds a whole alg typed with its closing rotation, as it would be submitted', async () => {
    const r = await analyze("y L' U L [x]")
    if (!r.ok) throw new Error(r.error)
    expect(r.analysis.canonical).toBe('y L′ U L [y′]')
    const alg = await addAlg("y L' U L [x]")
    expect((await found('"y L\' U L [x]"')).algs).toEqual([alg.canonical])
    expect((await found('"y L\' U L [y\']"')).algs).toEqual([alg.canonical])
    expect((await found('"y L\' U L"')).algs).toEqual([alg.canonical])
    expect((await found('"L\' U L y\'"')).algs).toEqual([alg.canonical]) // the stored closing rotation is part of the sequence
    expect((await found('"y L\' U L x"')).algs).toEqual([]) // a plain fragment's rotations are literal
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
    const id1 = await saveCase('OLL', O1, 0, 'Sune', ['OLL 27'], 'Zamboni-less.')
    expect((await found('sune')).cases).toEqual([`OLL/${O1}`])
    const id2 = await saveCase('OLL', O1, id1, 'Anti-Sune', [], 'Now with a new description.')
    expect((await found('sune')).cases).toEqual([`OLL/${O1}`])
    expect((await found('27')).cases).toEqual([]) // the old alias is gone
    expect((await found('zamboni')).cases).toEqual([])
    expect((await found('description')).cases).toEqual([`OLL/${O1}`])
    await saveCase('OLL', O1, id2, null, [], '')
    expect((await found('anti')).cases).toEqual([])
    expect((await found(`OLL ${O1}`)).cases).toEqual([`OLL/${O1}`]) // still there by its ids
  })

  it('indexes text with an unbroken token too long for an index entry, and finds it', async () => {
    const long = 'x'.repeat(6400)
    await saveCase('COLL', C1, 0, 'Longword', [], `${long} tail`)
    expect((await found('tail')).cases).toEqual([`COLL/${C1}`])
    expect((await found(long)).cases).toEqual([`COLL/${C1}`])
    expect((await found('x'.repeat(100))).cases).toEqual([`COLL/${C1}`]) // a word is its first 100 characters
    const sexy = await addAlg("R U R' U'")
    const [row] = await sql<Array<{ id: number }>>`select max(id)::int as id from revisions where alg_id = ${sexy.id}`
    expect((await saveRevision(sql, { algId: sexy.id, baseRevisionId: row?.id ?? 0, body: `${long} zzword`, summary: '', kind: 'edit', editor: NOBODY })).ok).toBe(true)
    expect((await found('zzword')).algs).toEqual([sexy.canonical])
  })

  it('never lets an older revision overwrite a newer one in the index', async () => {
    const a = await saveCase('ZBLL', Z1, 0, 'Older', [], 'older text')
    await saveCase('ZBLL', Z1, a, 'Newer', [], 'newer text')
    // A writer that waited on a lock runs its trigger after the newer revision has committed.
    await sql`select search_index_revision(r) from revisions r where r.id = ${a}`
    expect((await found('older')).cases).toEqual([])
    expect((await found('newer')).cases).toEqual([`ZBLL/${Z1}`])
  })

  it('handles deleted revisions and pages: no stale text, no orphan documents', async () => {
    const first = await saveCase('PLL', P6, 0, 'Version one', [], 'first words')
    const second = await saveCase('PLL', P6, first, 'Version two', [], 'second words')
    expect((await found('second')).cases).toEqual([`PLL/${P6}`])
    await sql`delete from revisions where id = ${second}`
    expect((await found('second')).cases).toEqual([])
    expect((await found('first')).cases).toEqual([`PLL/${P6}`])
    expect(await directTarget(sql, parseQuery('version one'))).toEqual({ kind: 'case', setId: 'PLL', caseId: P6, name: 'Version one' })
    await sql`delete from revisions where case_page_id = (select id from case_pages where set_id = 'PLL' and case_id = ${P6})`
    expect((await found('first')).cases).toEqual([])
    expect(await directTarget(sql, parseQuery('version one'))).toBeUndefined()
    expect((await sql`select 1 from search_docs d where d.kind = 'case' and not exists (select 1 from case_pages c where c.id = d.page_id)`).length).toBe(0)
    await sql`delete from case_pages where set_id = 'PLL' and case_id = ${P6}`

    // A page deleted outright takes its document with it.
    const before = await docCount()
    const m = await saveMethodRevision(sql, { baseRevisionId: 0, record: { name: 'Doomed', aliases: [], setIds: [], body: '' }, summary: '', kind: 'create', editor: NOBODY })
    expect(m.ok).toBe(true)
    expect(await docCount()).toBe(before + 1)
    if (m.ok) {
      await sql`delete from revisions where method_id = ${m.methodId}`
      await sql`delete from methods where id = ${m.methodId}`
    }
    expect(await docCount()).toBe(before)
    // Even a document left with no live page behind it can't be a hit or a redirect.
    await sql`insert into search_docs (kind, page_id, names, name_terms, terms, revision_id) values ('case', 424242, array['orphan'], array['orphan'], array['orphan'], 1)`
    expect(await directTarget(sql, parseQuery('orphan'))).toBeUndefined()
    expect((await found('orphan')).cases).toEqual([])
    await sql`delete from search_docs where page_id = 424242`
  })

  it('leaves out a case that no longer has a page, as the case page does', async () => {
    // F2L cases are listed only while an alg solves them.
    await addAlg("R U R' U'")
    const analysis = await analyze("R U R' U'")
    const caseId = analysis.ok ? analysis.analysis.sets.find((s) => s.id === 'F2L')?.caseId : undefined
    expect(caseId).toBeDefined()
    await saveCase('F2L', caseId ?? '', 0, 'Lonely pair', ['Solo'], '')
    expect((await found('lonely')).cases).toEqual([`F2L/${caseId}`])
    expect(await directTarget(sql, parseQuery('solo'))).toEqual({ kind: 'case', setId: 'F2L', caseId, name: 'Lonely pair' })
    // The algs solving it leave the case: the reanalysis path updates only analysis.
    await sql`
      update algs set analysis = jsonb_set(analysis, '{sets}', coalesce((
        select jsonb_agg(s) from jsonb_array_elements(analysis->'sets') s where not (s->>'id' = 'F2L' and s->>'caseId' = ${caseId ?? ''})), '[]'))`
    expect((await existingCases(sql, [{ setId: 'F2L', caseId: caseId ?? '' }])).size).toBe(0)
    expect((await found('lonely')).cases).toEqual([])
    expect(await directTarget(sql, parseQuery('solo'))).toBeUndefined()
    // A case the engine lists has its page, with or without algs; an unknown one or set has none.
    expect([...await existingCases(sql, [{ setId: 'PLL', caseId: P1 }, { setId: 'PLL', caseId: 'nope' }, { setId: 'NOPE', caseId: '1' }])]).toEqual([`PLL/${P1}`])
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
    expect(await target('t-perm')).toEqual({ kind: 'case', setId: 'PLL', caseId: P1, name: 'T-perm' })
    expect(await target('T-PERM')).toEqual({ kind: 'case', setId: 'PLL', caseId: P1, name: 'T-perm' })
    expect(await target('T PERM')).toBeUndefined() // a different name, though keyword search finds it
    expect(await target('café   TURN')).toEqual({ kind: 'case', setId: 'PLL', caseId: P1, name: 'T-perm' })
    expect(await target('Renamed')).toEqual({ kind: 'method', name: 'Renamed' })
    expect(await target('perms')).toEqual({ kind: 'set', id: 'PLL' })
    expect(await target('Permutation of the Last Layer')).toEqual({ kind: 'set', id: 'PLL' })
    expect(await target('perm')).toBeUndefined() // a word of a name isn't the name
    expect(await target('T-perm "R U"')).toBeUndefined()
    expect(await target('"T-perm"')).toBeUndefined()
    expect(await target('')).toBeUndefined()
    // Two pages with the one name: no redirect.
    await saveCase('COLL', C2, 0, 'Shared', [], '')
    expect(await target('Shared')).toEqual({ kind: 'case', setId: 'COLL', caseId: C2, name: 'Shared' })
    await saveCase('ZBLL', Z2, 0, 'Shared', [], '')
    expect(await target('Shared')).toBeUndefined()
    expect((await found('shared')).cases.sort()).toEqual([`COLL/${C2}`, `ZBLL/${Z2}`].sort())
  })

  it('has nothing for an empty, wordless, NUL or runaway-repeat query', async () => {
    expect(await found('')).toEqual(none)
    expect(await found('zzzqqq')).toEqual(none)
    expect(await found('\u0000')).toEqual(none)
    expect(await found('abc\u0000def')).toEqual(none)
    expect(await found("!!! ''' ---")).toEqual(none) // no words at all matches nothing, not everything
    expect(await directTarget(sql, parseQuery('\u0000'))).toBeUndefined()
    expect(await directTarget(sql, parseQuery('x\u0000y'))).toBeUndefined()
    const start = Date.now()
    expect((await found('"((R U)99999)99999"')).algs).toEqual([])
    expect(Date.now() - start).toBeLessThan(5000)
  })
})
