// Group URLs and breadcrumbs through several levels of groups, against
// Postgres, with a three-level grouping of ZBLL (no real set has one). Like the
// search tests, these run only when SEARCH_TEST_DATABASE_URL names a database.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { caseGroupIds, listedCases } from '../src/lib/server/case-ids'
import { seedListedCases, useTestCaseIds } from './case-registry'
import { SET_ID } from '../src/lib/analyzer/sets'
import { findSet } from '../src/lib/server/cases'
import { findCasePage, latestCaseRevision, saveCaseRevision } from '../src/lib/server/case-pages'
import { groupAt, groupCases, groupNaming } from '../src/lib/server/case-groups'
import { caseGroupCrumbs, findGroup } from '../src/lib/server/group-pages'
import { createTestDb, type TestDb } from './test-db'

useTestCaseIds()

const url = process.env.SEARCH_TEST_DATABASE_URL
const NOBODY = { ipHash: null, prefixHash: null }
const base = findSet(SET_ID.ZBLL)
if (base === undefined) throw new Error('No ZBLL set.')
const zbll = { ...base, grouping: [SET_ID.OCLL, SET_ID.COLL, SET_ID.ZBLL] as const }

describe.skipIf(url === undefined)('group pages through several levels', () => {
  let db: TestDb
  // Two OCLL groups, and a COLL group under each.
  let ocllS = ''
  let ocllT = ''
  let collS = ''
  let collT = ''
  let deepCase = ''

  const rename = async (setId: string, caseId: string, name: string): Promise<void> => {
    const page = await findCasePage(db.sql, setId, caseId)
    const latest = page !== undefined ? await latestCaseRevision(db.sql, page.id) : undefined
    const r = await saveCaseRevision(db.sql, {
      setId, caseId, baseRevisionId: latest?.id ?? 0, record: { name, aliases: [], body: '' }, summary: '', kind: 'edit', editor: NOBODY
    })
    expect(r.ok, JSON.stringify(r)).toBe(true)
  }

  beforeAll(async () => {
    if (url === undefined) return
    db = await createTestDb(url, 'groups')
    await seedListedCases(db.sql)
    const byOcll = caseGroupIds(SET_ID.ZBLL, SET_ID.OCLL)
    const byColl = caseGroupIds(SET_ID.ZBLL, SET_ID.COLL)
    const ocll = [...new Set([...byOcll.values()].filter((g): g is string => g !== null))]
    ;[ocllS = '', ocllT = ''] = ocll
    const collUnder = (o: string): string => [...byColl].find(([id, c]) => c !== null && byOcll.get(id) === o)?.[1] ?? ''
    collS = collUnder(ocllS)
    collT = collUnder(ocllT)
    deepCase = (listedCases(SET_ID.ZBLL) ?? []).find((c) => byOcll.get(c.id) === ocllS && byColl.get(c.id) === collS)?.id ?? ''
    await rename(SET_ID.OCLL, ocllS, 'S')
    await rename(SET_ID.OCLL, ocllT, 'T')
    await rename(SET_ID.COLL, collS, 'C1')
    await rename(SET_ID.COLL, collT, 'C2')
  }, 120_000)

  afterAll(async () => {
    if (url === undefined) return
    await db.drop()
  }, 60_000)

  it('finds a group at each level, its crumbs adding up the path', async () => {
    const one = await findGroup(db.sql, zbll, ['S'])
    expect(one).toMatchObject({ caseIds: [ocllS], redirect: undefined, crumbs: [{ name: 'S', path: '/puzzle/3x3x3/set/ZBLL/S' }] })
    const two = await findGroup(db.sql, zbll, ['S', 'C1'])
    expect(two).toMatchObject({
      caseIds: [ocllS, collS],
      redirect: undefined,
      crumbs: [{ name: 'S', path: '/puzzle/3x3x3/set/ZBLL/S' }, { name: 'C1', path: '/puzzle/3x3x3/set/ZBLL/S/C1' }]
    })
    expect(await findGroup(db.sql, zbll, ['S', collS])).toMatchObject({ caseIds: [ocllS, collS], redirect: undefined })
  })

  it('refuses a second-level group that belongs to another parent', async () => {
    expect(await findGroup(db.sql, zbll, ['S', 'C2'])).toBeUndefined()
    expect(await findGroup(db.sql, zbll, ['T', 'C1'])).toBeUndefined()
    expect(await findGroup(db.sql, zbll, ['T', 'C2'])).toMatchObject({ caseIds: [ocllT, collT] })
  })

  it('refuses a path with more groups than the set has levels with pages, or an unknown one', async () => {
    const third = [...caseGroupIds(SET_ID.ZBLL, SET_ID.ZBLL)].find(([id]) => id === deepCase)?.[1] ?? ''
    expect(third).not.toBe('')
    expect(await findGroup(db.sql, zbll, ['S', 'C1', third])).toBeUndefined()
    expect(await findGroup(db.sql, zbll, ['S', 'C1', 'skip'])).toBeUndefined()
    expect(await findGroup(db.sql, zbll, ['S', 'nope'])).toBeUndefined()
    expect(await findGroup(db.sql, zbll, [])).toBeUndefined()
    // The real ZBLL has one level with pages, so two segments are too many.
    expect(await findGroup(db.sql, base, ['S', 'C1'])).toBeUndefined()
  })

  it('redirects a path with 301 for a respelling in any segment and 302 once a segment is a former name', async () => {
    expect(await findGroup(db.sql, zbll, ['s', 'C1'])).toMatchObject({ redirect: 301 })
    expect(await findGroup(db.sql, zbll, ['S', 'c1'])).toMatchObject({ redirect: 301, crumbs: [{}, { path: '/puzzle/3x3x3/set/ZBLL/S/C1' }] })
    await rename(SET_ID.COLL, collS, 'C1b')
    expect(await findGroup(db.sql, zbll, ['s', 'C1'])).toMatchObject({ redirect: 302, crumbs: [{}, { path: '/puzzle/3x3x3/set/ZBLL/S/C1b' }] })
    expect(await findGroup(db.sql, zbll, ['S', 'C1b'])).toMatchObject({ redirect: undefined })
  })

  it('gives a case the group pages above it as breadcrumbs, with the paths adding up', async () => {
    const crumbs = await caseGroupCrumbs(db.sql, zbll, deepCase)
    expect(crumbs).toEqual([{ name: 'S', path: '/puzzle/3x3x3/set/ZBLL/S' }, { name: 'C1b', path: '/puzzle/3x3x3/set/ZBLL/S/C1b' }])
    // The real ZBLL has one level with pages.
    expect(await caseGroupCrumbs(db.sql, base, deepCase)).toEqual([{ name: 'S', path: '/puzzle/3x3x3/set/ZBLL/S' }])
  })

  it('walks a tree of groups by the same chain a group page is found by', async () => {
    const cards = (listedCases(SET_ID.ZBLL) ?? []).map((c) => ({ id: c.id }))
    const groups = groupCases(zbll, cards, await groupNaming(db.sql, zbll))
    const found = groupAt(groups, [ocllS, collS])
    expect(found).toMatchObject({ caseId: collS, name: 'C1b' })
    expect(found?.cases.map((c) => c.id)).toContain(deepCase)
    expect(found?.groups.length).toBeGreaterThan(0)
    expect(groupAt(groups, [ocllS, collT])).toBeUndefined()
    expect(groupAt(groups, [ocllS])?.groups.map((g) => g.caseId)).toContain(collS)
  })
})
