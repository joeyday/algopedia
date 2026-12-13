import { describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyzer'
import { SET_ID } from '../src/lib/analyzer/sets'
import { compareNames, sortByName } from '../src/lib/case-names'
import { caseCards, findSet } from '../src/lib/server/cases'
import type { SetMember } from '../src/lib/server/sets'

const sorted = (names: string[]): string[] => sortByName(names, (n) => n)

describe('the order of a set\'s cases', () => {
  it('is alphabetical by name, ignoring case', () => {
    expect(sorted(['Z-perm', 'h-perm', 'T-perm', 'Aa-perm', 'ab-perm'])).toEqual(['Aa-perm', 'ab-perm', 'h-perm', 'T-perm', 'Z-perm'])
  })

  it('compares numbers in names by value', () => {
    expect(sorted(['OLL 10', 'OLL 57', 'OLL 2', 'oll 3', 'OLL 1'])).toEqual(['OLL 1', 'OLL 2', 'oll 3', 'OLL 10', 'OLL 57'])
    expect(sorted(['Case 2-10', 'Case 10-1', 'Case 2-9'])).toEqual(['Case 2-9', 'Case 2-10', 'Case 10-1'])
    expect(sorted(['Gb-perm', 'Ga-perm', 'Gd-perm', 'Gc-perm'])).toEqual(['Ga-perm', 'Gb-perm', 'Gc-perm', 'Gd-perm'])
  })

  it('is the same however names that only differ by case or leading zeros arrive', () => {
    for (const pair of [['Sune', 'sune'], ['OLL 1', 'OLL 01']]) {
      expect(sorted(pair)).toEqual(sorted([...pair].reverse()))
    }
    expect(compareNames('Sune', 'Sune')).toBe(0)
    // Case never outweighs what follows it.
    expect(sorted(['sune 2', 'Sune 3', 'SUNE 1'])).toEqual(['SUNE 1', 'sune 2', 'Sune 3'])
  })

  it('puts cases with no name, or a blank one, last in the order given', () => {
    const cases = [
      { id: 'u1', name: null },
      { id: 'b', name: 'Bowtie' },
      { id: 'u2' },
      { id: 'u3', name: '' },
      { id: 'a', name: '  Anti-Sune ' },
      { id: 'u4', name: ' \t ' },
      { id: 'u5', name: undefined }
    ]
    const before = [...cases]
    expect(sortByName(cases, (c) => c.name).map((c) => c.id)).toEqual(['a', 'b', 'u1', 'u2', 'u3', 'u4', 'u5'])
    expect(cases).toEqual(before)
  })

  it('applies to F2L, whose cases are listed from the algs that solve them', async () => {
    const f2l = findSet(SET_ID.F2L)
    if (f2l === undefined) throw new Error('No F2L set.')
    const members: SetMember[] = []
    for (const alg of ["R U R'", "R U' R'", "F' U F", "F' U' F"]) {
      const r = await analyze(alg)
      if (!r.ok) throw new Error(r.error)
      const found = r.analysis.sets.find((s) => s.id === SET_ID.F2L)
      if (found === undefined) throw new Error(`${alg} isn't in F2L.`)
      // F2L's cases have no stored id in a test with no database: the key stands in for one.
      const membership = { id: found.id, name: found.name, diagram: found.diagram, caseId: found.caseKey }
      members.push({ canonical: r.analysis.canonical, stm: r.analysis.stm, caseState: r.analysis.caseState, membership })
    }
    const { cards } = caseCards(f2l, members)
    expect(cards).toHaveLength(4)
    const [first, second, third, fourth] = cards.map((c) => c.id)
    const names = new Map([[second, 'F2L 10'], [fourth, 'F2L 9']])
    expect(sortByName(cards, (c) => names.get(c.id)).map((c) => c.id)).toEqual([fourth, second, first, third])
  })
})
