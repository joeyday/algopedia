import { describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyzer'
import { aufVariants, identifyCase } from '../src/lib/analyzer/cases'
import { caseGroupIds, caseIdFor, listedCases } from '../src/lib/server/case-ids'
import { useTestCaseIds } from './case-registry'
import { ALG_SETS, SET_ID, type AlgSetId } from '../src/lib/analyzer/sets'
import { caseCards, findSet } from '../src/lib/server/cases'
import { type CaseGroup, type GroupNaming, groupCases, groupingSets } from '../src/lib/server/case-groups'
import { casePage, setPage } from '../src/copy'
import { CASE_NAMES } from '../scripts/data/case-names'

useTestCaseIds()

/** The id of the case of a set that an alg solves. */
async function caseOf (setId: AlgSetId, alg: string): Promise<string> {
  const r = await analyze(alg)
  if (!r.ok) throw new Error(`${alg}: ${r.error}`)
  const found = r.analysis.sets.find((s) => s.id === setId)
  if (found === undefined) throw new Error(`${alg} isn't in ${setId}.`)
  return caseIdFor(setId, found.caseKey)
}

/** Names for every grouping set, with the standard names of `named` sets' cases. */
async function standardNaming (...named: AlgSetId[]): Promise<Map<AlgSetId, GroupNaming>> {
  const naming = new Map<AlgSetId, GroupNaming>()
  for (const { id, name } of ALG_SETS) {
    const caseNames = new Map<string, string>()
    if (named.includes(id)) {
      // OCLL's cases go by the short names of the OLL cases that orient only corners.
      for (const e of CASE_NAMES.filter((e) => e.set === (id === SET_ID.OCLL ? 'OLL' : name))) {
        if (id !== SET_ID.OCLL) caseNames.set(await caseOf(id, e.alg), e.name)
        else if (/^OLL 2[1-7]$/.test(e.name)) caseNames.set(await caseOf(id, e.alg), (e.aliases[0] ?? '').replace('Antisune', 'AS').replace('Sune', 'S'))
      }
    }
    naming.set(id, { setName: name, caseNames, urlNames: new Map(caseNames) })
  }
  return naming
}

async function grouped (setId: AlgSetId, naming: Map<AlgSetId, GroupNaming>): Promise<Array<CaseGroup<{ id: string }>>> {
  const set = findSet(setId)
  if (set === undefined) throw new Error(`No ${setId} set.`)
  return groupCases(set, caseCards(set, []).cards, naming)
}

const sizes = (groups: Array<CaseGroup<unknown>>): Array<[string, number]> => groups.map((g) => [g.name, g.cases.length])
const named = (groups: Array<CaseGroup<{ id: string }>>, name: string): CaseGroup<{ id: string }> => {
  const found = groups.find((g) => g.name === name)
  if (found === undefined) throw new Error(`No ${name} group.`)
  return found
}
const ids = (g: { cases: Array<{ id: string }> }): string[] => g.cases.map((c) => c.id).sort()

const AA = "x R' U R' D2 R U' R' D2 R2 [x']"
const E = "x' R U' R' D R U R' D' R U R' D R U' R' D' [x]"
const UA = "R U' R U R U R U' R' U' R2"
const CORNERS_ADJACENT = "R U R' U' R' F R2 U' R' U' R U R' F'" // T-perm
const CORNERS_DIAGONAL = "F R U' R' U' R U R' F' R U R' U' R' F R F'" // Y-perm

describe('case groups', () => {
  it('groups only the sets that name a grouping', () => {
    const nameOf = (id: AlgSetId): string => findSet(id)?.name ?? id
    expect(Object.fromEntries(ALG_SETS.map((s) => [s.name, groupingSets(s).map(nameOf)]))).toEqual({
      F2L: [], ZBLS: [], OLL: ['EOLL'], EOLL: [], OCLL: [], PLL: ['CPLL'], CPLL: [], EPLL: [], ZBLL: ['OCLL', 'COLL'], COLL: ['OCLL'], CMLL: ['OCLL']
    })
  })

  it('puts every case in exactly one group at each level, adding up to the set', async () => {
    const naming = await standardNaming()
    for (const set of ALG_SETS.filter((s) => s.grouping !== undefined)) {
      const all = listedCases(set.id)?.map((c) => c.id).sort() ?? []
      let level = await grouped(set.id, naming)
      for (const groupSet of groupingSets(set)) {
        expect(level.flatMap(ids).sort(), `${set.id} by ${groupSet}`).toEqual(all)
        expect(level.reduce((n, g) => n + g.cases.length, 0)).toBe(all.length)
        expect(caseGroupIds(set.id, groupSet).size).toBe(all.length)
        for (const g of level.filter((g) => g.groups.length > 0)) expect(g.groups.flatMap(ids).sort()).toEqual(ids(g))
        level = level.flatMap((g) => g.groups)
      }
    }
  })

  it('groups PLL by CPLL', async () => {
    const naming = await standardNaming()
    const adjacent = await caseOf(SET_ID.CPLL, CORNERS_ADJACENT)
    const diagonal = await caseOf(SET_ID.CPLL, CORNERS_DIAGONAL)
    naming.set(SET_ID.CPLL, { setName: 'CPLL', caseNames: new Map([[adjacent, 'Adjacent swap'], [diagonal, 'Diagonal swap']]), urlNames: new Map() })
    const groups = await grouped(SET_ID.PLL, naming)
    expect(sizes(groups)).toEqual([['Adjacent swap', 12], ['Diagonal swap', 5], [setPage.skipGroup('CPLL'), 4]])
    expect(groups.map((g) => g.caseId)).toEqual([adjacent, diagonal, null])
    expect(ids(named(groups, 'Adjacent swap'))).toContain(await caseOf(SET_ID.PLL, AA))
    expect(ids(named(groups, 'Diagonal swap'))).toContain(await caseOf(SET_ID.PLL, E))
    expect(ids(named(groups, 'CPLL skip'))).toContain(await caseOf(SET_ID.PLL, UA))
    expect(groups.every((g) => g.groups.length === 0)).toBe(true)
  })

  it('groups ZBLL by OCLL, then by COLL', async () => {
    const groups = await grouped(SET_ID.ZBLL, await standardNaming(SET_ID.OCLL))
    expect(sizes(groups)).toEqual([['AS', 72], ['H', 40], ['L', 72], ['Pi', 72], ['S', 72], ['T', 72], ['U', 72], ['OCLL skip', 21]])
    expect(named(groups, 'T').groups.map((g) => g.cases.length)).toEqual([12, 12, 12, 12, 12, 12])
    for (const g of groups) expect(g.groups.reduce((n, sub) => n + sub.cases.length, 0), g.name).toBe(g.cases.length)

    // Within the OCLL skip are the PLLs, divided as PLL by CPLL divides them.
    const skip = named(groups, 'OCLL skip')
    expect(skip.groups.map((g) => g.cases.length).sort((a, b) => a - b)).toEqual([4, 5, 12])
    expect(skip.groups.at(-1)).toMatchObject({ caseId: null, name: 'COLL skip' })
    const pll = await grouped(SET_ID.PLL, await standardNaming())
    const zbll = findSet(SET_ID.ZBLL)
    if (zbll === undefined) throw new Error('No ZBLL set.')
    const zbllOf = new Map(listedCases(SET_ID.PLL)?.map((c) => [c.id, caseIdFor(SET_ID.ZBLL, identifyCase(zbll, aufVariants(c.representative))?.key ?? '')]))
    expect(zbllOf.size).toBe(21)
    const partition = (lists: string[][]): string[] => lists.map((l) => [...l].sort().join()).sort()
    expect(partition(skip.groups.map(ids))).toEqual(partition(pll.map((g) => g.cases.map((c) => zbllOf.get(c.id) ?? ''))))
  })

  it.each([SET_ID.COLL, SET_ID.CMLL] as const)('groups %s by OCLL', async (setId) => {
    const groups = await grouped(setId, await standardNaming(SET_ID.OCLL))
    expect(sizes(groups)).toEqual([['AS', 6], ['H', 4], ['L', 6], ['Pi', 6], ['S', 6], ['T', 6], ['U', 6], ['OCLL skip', 2]])
    const sune = CASE_NAMES.find((e) => e.name === 'OLL 27')?.alg ?? ''
    expect(ids(named(groups, 'S'))).toContain(await caseOf(setId, sune))
    expect(ids(named(groups, 'OCLL skip'))).toContain(await caseOf(setId, CORNERS_DIAGONAL))
  })

  it('groups OLL by EOLL', async () => {
    const groups = await grouped(SET_ID.OLL, await standardNaming())
    expect(groups).toHaveLength(4)
    expect(groups.at(-1)).toMatchObject({ caseId: null, name: 'EOLL skip' })
    expect(groups.at(-1)?.cases).toHaveLength(7)
    expect(groups.reduce((n, g) => n + g.cases.length, 0)).toBe(57)
  })

  it('names unnamed groups as unnamed cases are, and orders named, unnamed, then skip', async () => {
    const eoll = listedCases(SET_ID.EOLL)?.map((c) => c.id) ?? []
    const [first = '', second = '', third = ''] = eoll
    const naming = await standardNaming()
    naming.set(SET_ID.EOLL, { setName: 'Edges', caseNames: new Map([[third, 'Line']]), urlNames: new Map() })
    const groups = await grouped(SET_ID.OLL, naming)
    expect(groups.map((g) => g.name)).toEqual(['Line', casePage.title('Edges', first), casePage.title('Edges', second), 'Edges skip'])

    naming.set(SET_ID.EOLL, { setName: 'EOLL', caseNames: new Map([[first, 'Case 10'], [second, 'case 9'], [third, 'Dot']]), urlNames: new Map() })
    expect((await grouped(SET_ID.OLL, naming)).map((g) => g.name)).toEqual(['case 9', 'Case 10', 'Dot', 'EOLL skip'])
  })

  it('groups to any number of levels, and gives a page to each group that divides again', async () => {
    const zbll = findSet(SET_ID.ZBLL)
    if (zbll === undefined) throw new Error('No ZBLL set.')
    const three = { ...zbll, grouping: [SET_ID.OCLL, SET_ID.COLL, SET_ID.ZBLL] as const }
    expect(groupingSets(three)).toEqual([SET_ID.OCLL, SET_ID.COLL, SET_ID.ZBLL])
    const groups = groupCases(three, caseCards(zbll, []).cards, await standardNaming(SET_ID.OCLL))
    const levels = [groups, groups.flatMap((g) => g.groups), groups.flatMap((g) => g.groups).flatMap((g) => g.groups)]
    // Every group of the first two levels divides again, so it has a page; the third level's are sections.
    for (const level of levels.slice(0, 2)) expect(level.every((g) => g.groups.length > 0)).toBe(true)
    expect(levels[2]?.every((g) => g.groups.length === 0)).toBe(true)
    for (const level of levels) expect(level.reduce((n, g) => n + g.cases.length, 0)).toBe(493)
    expect(levels.map((l) => l.length)).toEqual([8, 43, 493])
    expect(named(groups, 'T').groups.map((g) => g.cases.length)).toEqual([12, 12, 12, 12, 12, 12])
    expect(named(groups, 'T').groups[0]?.groups.map((g) => g.cases.length).every((n) => n === 1)).toBe(true)
  })

  it('names each group by its grouping set\'s case, with a URL segment', async () => {
    const naming = await standardNaming(SET_ID.OCLL)
    const groups = await grouped(SET_ID.ZBLL, naming)
    expect(groups.map((g) => g.segment)).toEqual(['AS', 'H', 'L', 'Pi', 'S', 'T', 'U', 'skip'])
    // A grouping case whose URL name is "skip" goes by its id, so it isn't taken for the skip group.
    const [first = ''] = naming.get(SET_ID.OCLL)?.caseNames.keys() ?? []
    naming.set(SET_ID.OCLL, { setName: 'OCLL', caseNames: new Map([[first, 'Skip']]), urlNames: new Map([[first, 'Skip']]) })
    const again = await grouped(SET_ID.ZBLL, naming)
    expect(again.find((g) => g.caseId === first)?.segment).toBe(first)
    expect(again.filter((g) => g.segment === 'skip')).toHaveLength(1)
  })

  it('keeps the order of the cases it\'s given within each group', async () => {
    const set = findSet(SET_ID.ZBLL)
    if (set === undefined) throw new Error('No ZBLL set.')
    const cards = caseCards(set, []).cards.reverse()
    const position = new Map(cards.map((c, i) => [c.id, i]))
    const all = groupCases(set, cards, await standardNaming()).flatMap((g) => [g, ...g.groups])
    for (const g of all) {
      const at = g.cases.map((c) => position.get(c.id) ?? -1)
      expect(at).toEqual([...at].sort((a, b) => a - b))
    }
  })
})
