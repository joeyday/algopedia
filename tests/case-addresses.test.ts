// Case addresses through group pages, against Postgres: ZBLL's cases live under
// the groups OCLL's cases make (/set/ZBLL/S/23). Like the search tests, these
// run only when SEARCH_TEST_DATABASE_URL names a database to build a throwaway
// schema in, which is dropped afterwards.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { caseGroupIds, enumerateCases } from '../src/lib/analyzer/cases'
import { SET_ID } from '../src/lib/analyzer/sets'
import { findSet } from '../src/lib/server/cases'
import { findCasePage, latestCaseRevision, saveCaseRevision, type SaveCaseResult } from '../src/lib/server/case-pages'
import { findSetPage, latestSetRevision, saveSetRevision } from '../src/lib/server/set-pages'
import { registerPageIds } from '../src/lib/server/page-ids'
import { findCase, rebuildAddresses, replayAddresses, setCaseAddresses } from '../src/lib/server/case-addresses'
import { findGroup } from '../src/lib/server/group-pages'
import { connect } from '../src/lib/server/pg'
import { createTestDb, type TestDb } from './test-db'

const url = process.env.SEARCH_TEST_DATABASE_URL
const NOBODY = { ipHash: null, prefixHash: null }
const ZBLL = findSet(SET_ID.ZBLL)
if (ZBLL === undefined) throw new Error('No ZBLL set.')

// Two OCLL groups of ZBLL, and three ZBLL cases in the first and two in the second.
const byOcll = caseGroupIds(SET_ID.ZBLL, SET_ID.OCLL)
const ocll = [...new Set([...byOcll.values()].filter((g): g is string => g !== null))]
const [ocllS = '', ocllT = ''] = ocll
const inGroup = (g: string | null): string[] => (enumerateCases(SET_ID.ZBLL)?.cases ?? []).map((c) => c.id).filter((id) => byOcll.get(id) === g)
const [s1 = '', s2 = '', s3 = ''] = inGroup(ocllS)
const [t1 = '', t2 = ''] = inGroup(ocllT)
const [k1 = '', k2 = ''] = inGroup(null)

describe.skipIf(url === undefined)('case addresses through group pages', () => {
  let db: TestDb
  let sql: TestDb['sql']

  beforeAll(async () => {
    if (url === undefined) return
    db = await createTestDb(url, 'addresses')
    sql = db.sql
  }, 120_000)

  beforeEach(async () => {
    await sql`truncate revisions, case_pages, set_pages, case_addresses restart identity cascade`
  })

  afterAll(async () => {
    if (url === undefined) return
    await db.drop()
  }, 60_000)

  const tryCase = async (setId: string, caseId: string, name: string | null, aliases: string[] = []): Promise<SaveCaseResult> => {
    const page = await findCasePage(sql, setId, caseId)
    const base = page !== undefined ? (await latestCaseRevision(sql, page.id))?.id ?? 0 : 0
    return await saveCaseRevision(sql, { setId, caseId, baseRevisionId: base, record: { name, aliases, body: '' }, summary: '', kind: 'edit', editor: NOBODY })
  }
  const save = async (setId: string, caseId: string, name: string | null, aliases: string[] = []): Promise<void> => {
    const r = await tryCase(setId, caseId, name, aliases)
    expect(r.ok, JSON.stringify(r)).toBe(true)
  }
  const saveSet = async (setId: string, name: string | null, aliases: string[] = []): Promise<void> => {
    const page = await findSetPage(sql, setId)
    const base = page !== undefined ? (await latestSetRevision(sql, page.id))?.id ?? 0 : 0
    const r = await saveSetRevision(sql, { setId, baseRevisionId: base, record: { name, aliases, body: '' }, summary: '', kind: 'edit', editor: NOBODY })
    expect(r.ok, JSON.stringify(r)).toBe(true)
  }
  /** A case named as saves refuse now (its own id, however it's spelled), written straight to the database as data from before would be, with the addresses rebuilt from it. */
  const saveLegacy = async (setId: string, caseId: string, name: string): Promise<void> => {
    await registerPageIds(sql, 'case', [caseId])
    const [page] = await sql<Array<{ id: number }>>`
      insert into case_pages (set_id, case_id) values (${setId}, ${caseId}) on conflict (case_id) do update set set_id = excluded.set_id returning id`
    await sql`insert into revisions (case_page_id, name, aliases, body, summary, kind) values (${page?.id ?? 0}, ${name}, '{}', '', '', 'edit')`
    await sql.begin(async (tx) => await rebuildAddresses(tx))
  }
  const find = async (path: string): ReturnType<typeof findCase> => await findCase(sql, ZBLL, path.split('/'))
  const addressOf = async (caseId: string): Promise<string | undefined> => (await setCaseAddresses(sql, ZBLL)).get(caseId)
  /** The ZBLL rows of the table as `key state` lines. */
  const table = async (): Promise<string[]> => (await sql<Array<{ key: string, case_id: string, is_current: boolean, is_canonical: boolean }>>`
    select key, case_id, is_current, is_canonical from case_addresses where set_id = ${SET_ID.ZBLL} order by key`)
    .map((r) => `${r.key} ${r.is_current ? (r.is_canonical ? 'canonical' : 'alias') : 'former'}`)

  it('puts a case below its groups, whose names are cut from its own a level at a time', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'S', ['Sune'])
    await save(SET_ID.ZBLL, s1, 'ZBLL S23', ['Sune 24'])
    expect(await addressOf(s1)).toBe('S/23')
    expect(await find('S/23')).toEqual({ caseId: s1, redirect: undefined })
    expect(await find('S/24')).toEqual({ caseId: s1, redirect: undefined }) // an alias loads in place
    expect(await table()).toEqual(['s/23 canonical', 's/24 alias'])
    // The full name and the flat address aren't addresses.
    expect(await find('ZBLL_S23')).toBeUndefined()
    expect(await find('S23')).toBeUndefined()
    expect(await find('23')).toBeUndefined()
  })

  it('spells the address with the group when a path has more levels of grouping or fewer', async () => {
    // With no group page (one level of grouping, sections instead) the name is cut of the set's alone.
    const zblsLike = { ...ZBLL, grouping: [SET_ID.OCLL] as const }
    expect(zblsLike.grouping).toHaveLength(1)
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'S')
    await save(SET_ID.ZBLL, s1, 'ZBLL S23')
    expect(await addressOf(s1)).toBe('S/23') // ZBLL's groups have pages
    // PLL, OLL and the rest have sections only: their cases keep flat paths.
    await save(SET_ID.OLL, enumerateCases(SET_ID.OLL)?.cases[0]?.id ?? '', 'OLL 7')
    expect([...await setCaseAddresses(sql, findSet(SET_ID.OLL) ?? ZBLL)].map(([, a]) => a)).toEqual(['OLL 7'])
  })

  it('keeps a case named only for its group at the group\'s path, and lets groups share a name', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'S')
    await save(SET_ID.OCLL, ocllT, 'T')
    await save(SET_ID.ZBLL, s1, 'ZBLL S')
    await save(SET_ID.ZBLL, s2, 'S23')
    await save(SET_ID.ZBLL, s3, 'ZBLL 24')
    await save(SET_ID.ZBLL, t1, 'ZBLL T23')
    await save(SET_ID.ZBLL, t2, 'T 24')
    expect(await table()).toEqual(['s/23 canonical', 's/24 canonical', 's/s canonical', 't/23 canonical', 't/24 canonical'])
    expect(await find('S/S')).toEqual({ caseId: s1, redirect: undefined })
    expect(await find('T/23')).toEqual({ caseId: t1, redirect: undefined })
    expect(await find('S/23')).toEqual({ caseId: s2, redirect: undefined })
    // Full names stay unique across the set.
    expect(await tryCase(SET_ID.ZBLL, s3, 's23')).toMatchObject({ ok: false, reason: 'nameTaken', caseId: s2 })
    // A path is no case unless a case is in the groups it names.
    expect(await find('T/S')).toBeUndefined()
  })

  it('refuses a case save that would take another case\'s address in a path', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'S')
    await save(SET_ID.ZBLL, s1, 'ZBLL S23')
    expect(await tryCase(SET_ID.ZBLL, s2, '23')).toMatchObject({ ok: false, reason: 'addressClash', clash: { kind: 'taken', address: 'S/23', caseId: s2, otherId: s1, setId: SET_ID.ZBLL } })
    expect(await tryCase(SET_ID.ZBLL, s2, 'ZBLL S 23')).toMatchObject({ ok: false, reason: 'addressClash' })
    await save(SET_ID.ZBLL, t1, '23') // another group's path, so another address
    expect(await find('S/23')).toEqual({ caseId: s1, redirect: undefined })
  })

  it('redirects a path through a group by another name, and one through a name the group has let go of', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'S', ['Sune'])
    await save(SET_ID.ZBLL, s1, 'ZBLL S23')
    expect(await find('Sune/23')).toEqual({ caseId: s1, redirect: 301 })
    expect(await find('s/23')).toEqual({ caseId: s1, redirect: 301 })
    expect(await find(`${ocllS}/23`)).toEqual({ caseId: s1, redirect: 301 })
    expect(await find('Sune/24')).toBeUndefined()
    expect(await find('Nope/23')).toBeUndefined()
    await save(SET_ID.OCLL, ocllS, 'Salt', ['Sune'])
    // The group's old segment is former, so the old path redirects for a while.
    expect(await find('S/23')).toEqual({ caseId: s1, redirect: 302 })
    expect(await find('Salt/S23')).toEqual({ caseId: s1, redirect: undefined })
    expect(await find('Sune/S23')).toEqual({ caseId: s1, redirect: 301 })
  })

  it('opens a case by its id, on its own or at the end of its group path', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'S')
    await save(SET_ID.ZBLL, s1, 'ZBLL S23')
    expect(await find(s1)).toEqual({ caseId: s1, redirect: undefined })
    expect(await find(s1.toUpperCase())).toEqual({ caseId: s1, redirect: undefined })
    expect(await find(`S/${s1}`)).toEqual({ caseId: s1, redirect: undefined })
    expect(await find(`T/${s1}`)).toBeUndefined()
    // A case with no name is at its id below its groups.
    expect(await addressOf(s2)).toBe(`S/${s2}`)
    expect(await addressOf(k1)).toBe(`skip/${k1}`)
    expect(await addressOf(t1)).toBe(`${ocllT}/${t1}`) // its grouping case has no name either
    expect(await find(`S/${s2}`)).toEqual({ caseId: s2, redirect: undefined })
  })

  it('serves a case under a group with no name, or one that reads as skip, without redirecting it to itself', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    for (const grouping of [null, 'Skip']) {
      if (grouping !== null) await save(SET_ID.OCLL, ocllS, grouping)
      await tryCase(SET_ID.ZBLL, s2, `ZBLL ${s2}x`) // named, under the group
      expect(await find(`${ocllS}/${s1}`), String(grouping)).toEqual({ caseId: s1, redirect: undefined }) // unnamed
      expect(await find(`${ocllS}/${s2}x`), String(grouping)).toEqual({ caseId: s2, redirect: undefined })
      expect(await addressOf(s1)).toBe(`${ocllS}/${s1}`)
      expect(await findGroup(sql, ZBLL, [ocllS]), String(grouping)).toMatchObject({ redirect: undefined })
      // Another capitalization of the id is another spelling.
      expect(await find(`${ocllS.toUpperCase()}/${s1}`)).toEqual({ caseId: s1, redirect: 301 })
      expect(await findGroup(sql, ZBLL, [ocllS.toUpperCase()])).toMatchObject({ caseIds: [ocllS], redirect: 301 })
    }
    await save(SET_ID.OCLL, ocllS, 'S')
    // Once the group has a name, its id is another way in, and redirects.
    expect(await find(`${ocllS}/${s1}`)).toEqual({ caseId: s1, redirect: 301 })
  })

  it('refuses a name whose address would be below a group at another case\'s id (F2)', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'S')
    expect(await tryCase(SET_ID.ZBLL, s1, `ZBLL S ${s2}`)).toMatchObject({ ok: false, reason: 'addressClash', clash: { kind: 'id', caseId: s1, otherId: s2 } })
    expect(await find(`S/${s2}`)).toEqual({ caseId: s2, redirect: undefined })
    await save(SET_ID.ZBLL, s2, `ZBLL S ${s2}`) // its own id is fine
  })

  it('lets a case\'s id win over a row of the table, so naming a case its own id and clearing it loops nowhere (F3)', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'S')
    await saveLegacy(SET_ID.ZBLL, s3, s3)
    expect(await addressOf(s3)).toBe(`S/${s3}`)
    expect(await find(`S/${s3}`)).toEqual({ caseId: s3, redirect: undefined })
    await save(SET_ID.ZBLL, s3, null)
    expect(await table()).toEqual([`s/${s3} former`])
    expect(await find(`S/${s3}`)).toEqual({ caseId: s3, redirect: undefined })
    expect(await addressOf(s3)).toBe(`S/${s3}`)
    await save(SET_ID.ZBLL, s3, 'ZBLL 9')
    expect(await find(`S/${s3}`)).toEqual({ caseId: s3, redirect: undefined }) // the id still loads in place
    expect(await find('S/9')).toEqual({ caseId: s3, redirect: undefined })
  })

  it('serves a group named its own id in another spelling at that spelling, without redirecting it to itself', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    for (const name of [ocllS.toUpperCase(), `${ocllS}_`]) {
      await saveLegacy(SET_ID.OCLL, ocllS, name)
      await tryCase(SET_ID.ZBLL, s1, `ZBLL ${name}x`)
      const segment = name.replaceAll(' ', '_')
      expect(await findGroup(sql, ZBLL, [segment]), name).toMatchObject({ caseIds: [ocllS], redirect: undefined })
      expect(await addressOf(s2)).toBe(`${name}/${s2}`)
      expect(await find(`${segment}/${s2}`), name).toEqual({ caseId: s2, redirect: undefined })
      expect(await find(`${ocllS}/${s2}`), name).toEqual({ caseId: s2, redirect: 301 }) // the id in its own spelling is another one
    }
  })

  it('rebuilds only once the writers of every set have finished', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    const holder = connect(url ?? '', { max: 1, searchPath: `${db.schema},public` })
    const rebuilder = connect(url ?? '', { max: 1, searchPath: `${db.schema},public` })
    try {
      const [{ pid = 0 } = {}] = await rebuilder<Array<{ pid: number }>>`select pg_backend_pid() as pid`
      let done = false
      await holder.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtextextended(${'case-names:' + SET_ID.OLL}, 0))`
        rebuilder.begin(async (tx2) => await rebuildAddresses(tx2)).then(() => { done = true }, () => {})
        await expect.poll(async () => (await sql<Array<{ n: number }>>`select count(*)::int as n from pg_stat_activity where pid = ${pid} and wait_event_type = 'Lock'`)[0]?.n ?? 0, { timeout: 10_000 }).toBe(1)
        expect(done).toBe(false)
      })
      await expect.poll(() => done, { timeout: 10_000 }).toBe(true)
    } finally {
      await Promise.all([holder.end(), rebuilder.end()])
    }
  })

  it('opens a group by its grouping case\'s id in any capitalization (F5)', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'S')
    for (const segment of [ocllS, ocllS.toUpperCase()]) {
      expect(await findGroup(sql, ZBLL, [segment]), segment).toMatchObject({ caseIds: [ocllS], redirect: undefined, crumbs: [{ path: '/set/ZBLL/S' }] })
    }
    await save(SET_ID.ZBLL, s1, 'ZBLL S23')
    expect(await find(`${ocllS.toUpperCase()}/23`)).toEqual({ caseId: s1, redirect: 301 })
  })

  it('puts cases of the skip group below "skip", and spells a grouping case that would read as it by its id', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.ZBLL, k1, 'ZBLL 1')
    expect(await addressOf(k1)).toBe('skip/1')
    expect(await find('skip/1')).toEqual({ caseId: k1, redirect: undefined })
    expect(await find('Skip/1')).toEqual({ caseId: k1, redirect: 301 })
    await save(SET_ID.OCLL, ocllS, 'Skip')
    await save(SET_ID.ZBLL, s1, 'ZBLL 2')
    expect(await addressOf(s1)).toBe(`${ocllS}/2`)
    expect(await find(`${ocllS}/2`)).toEqual({ caseId: s1, redirect: undefined })
    expect(await find('skip/2')).toBeUndefined()
    await save(SET_ID.ZBLL, k2, 'skip')
    expect(await addressOf(k2)).toBe('skip/skip')
  })

  it('moves the cases under a grouping case that is renamed, the old addresses becoming former', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'S')
    await save(SET_ID.ZBLL, s1, 'ZBLL S23', ['Fish'])
    await save(SET_ID.ZBLL, t1, 'T 5')
    await save(SET_ID.OCLL, ocllS, 'OCLL Sune')
    expect(await addressOf(s1)).toBe('OCLL Sune/S23')
    expect(await table()).toEqual([`${ocllT}/t 5 canonical`, 'ocll sune/fish alias', 'ocll sune/s23 canonical', 's/23 former', 's/fish former'])
    expect(await find('S/23')).toEqual({ caseId: s1, redirect: 302 })
    expect(await find('OCLL_Sune/S23')).toEqual({ caseId: s1, redirect: undefined })
    expect(await find('ocll_sune/S23')).toEqual({ caseId: s1, redirect: 301 })
    // The group's own page follows the same table.
    expect(await findGroup(sql, ZBLL, ['S'])).toMatchObject({ redirect: 302, crumbs: [{ name: 'OCLL Sune', path: '/set/ZBLL/OCLL_Sune' }] })
  })

  it('moves the cases when the set of the grouping case is renamed, the grouping case\'s short form changing', async () => {
    await saveSet(SET_ID.OCLL, 'OCLL')
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'OCLL S')
    await save(SET_ID.ZBLL, s1, 'ZBLL S23')
    expect(await addressOf(s1)).toBe('S/23')
    await saveSet(SET_ID.OCLL, 'Orient corners')
    expect(await addressOf(s1)).toBe('OCLL S/S23') // "OCLL S" is no longer cut of its name
    expect(await find('S/23')).toEqual({ caseId: s1, redirect: 302 })
  })

  it('refuses a grouping case save that would give two cases below it the same address', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'S')
    await save(SET_ID.ZBLL, s1, 'ZBLL S 5')
    await save(SET_ID.ZBLL, s2, 'Z 5')
    const before = await table()
    // With Z another name of the group, both would be at S/5.
    expect(await tryCase(SET_ID.OCLL, ocllS, 'S', ['Z'])).toMatchObject({ ok: false, reason: 'addressClash', clash: { setId: SET_ID.ZBLL, address: 'S/5', kind: 'taken' } })
    expect(await table()).toEqual(before)
    expect(await find('S/5')).toEqual({ caseId: s1, redirect: undefined })
    await save(SET_ID.OCLL, ocllS, 'S', ['Y'])
  })

  it('refuses a set save for the same reason, naming the clash', async () => {
    await save(SET_ID.OCLL, ocllS, 'OCLL S')
    await save(SET_ID.ZBLL, s1, 'ZBLL S 5')
    await save(SET_ID.ZBLL, s2, 'Orient S 5')
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    const r = await tryCaseSet(SET_ID.ZBLL, 'ZBLL', ['Orient'])
    expect(r).toMatchObject({ ok: false, reason: 'addressClash', clash: { setId: SET_ID.ZBLL, address: 'OCLL S/S 5' } })
  })
  const tryCaseSet = async (setId: string, name: string, aliases: string[]): ReturnType<typeof saveSetRevision> => {
    const page = await findSetPage(sql, setId)
    const base = page !== undefined ? (await latestSetRevision(sql, page.id))?.id ?? 0 : 0
    return await saveSetRevision(sql, { setId, baseRevisionId: base, record: { name, aliases, body: '' }, summary: '', kind: 'edit', editor: NOBODY })
  }

  it('rebuilds from history the table that saves kept, grouping cases and set renames included', async () => {
    await saveSet(SET_ID.OCLL, 'OCLL')
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'OCLL S', ['Sune'])
    await save(SET_ID.OCLL, ocllT, 'T')
    await save(SET_ID.ZBLL, s1, 'ZBLL S23', ['Sune 24'])
    await save(SET_ID.ZBLL, t1, 'ZBLL T 5')
    await save(SET_ID.ZBLL, k1, 'ZBLL 1')
    await save(SET_ID.OCLL, ocllS, 'OCLL Sune')
    await saveSet(SET_ID.OCLL, 'Orient')
    await save(SET_ID.ZBLL, s1, 'ZBLL S23', ['Sune 25'])
    await saveSet(SET_ID.ZBLL, 'Zero')
    await save(SET_ID.ZBLL, s1, null)
    const kept = await sql<Array<{ set_id: string, key: string, case_id: string, spelling: string, is_current: boolean, is_canonical: boolean }>>`
      select set_id, key, case_id, spelling, is_current, is_canonical from case_addresses order by set_id collate "C", key collate "C"`
    const { rows, clashes } = await replayAddresses(sql)
    expect(clashes).toEqual([])
    const rebuilt = [...rows].flatMap(([setId, stored]) => [...stored.values()].map((r) => ({
      set_id: setId, key: r.key, case_id: r.caseId, spelling: r.spelling, is_current: r.current, is_canonical: r.canonical
    }))).sort((a, b) => `${a.set_id}/${a.key}` < `${b.set_id}/${b.key}` ? -1 : 1)
    expect(kept.filter((r) => r.set_id === SET_ID.ZBLL).length > 5).toBe(true)
    expect(rebuilt).toEqual(kept)
  })

  it('drops, when rebuilt, the paths only an old grouping gave, and keeps no history for them', async () => {
    await saveSet(SET_ID.ZBLL, 'ZBLL')
    await save(SET_ID.OCLL, ocllS, 'S')
    await save(SET_ID.ZBLL, s1, 'ZBLL S23')
    expect(await table()).toEqual(['s/23 canonical'])
    const grouping = ZBLL.grouping
    // The groupings in code are replaced by community-defined ones one day; here one level of them has no pages.
    ;(ZBLL as { grouping: readonly string[] | undefined }).grouping = [SET_ID.COLL]
    try {
      const { rows } = await replayAddresses(sql)
      expect([...(rows.get(SET_ID.ZBLL)?.values() ?? [])].map((r) => `${r.key} ${r.current ? 'current' : 'former'}`)).toEqual(['s23 current'])
    } finally {
      ;(ZBLL as { grouping: readonly string[] | undefined }).grouping = grouping
    }
  })
})
