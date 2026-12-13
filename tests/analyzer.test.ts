import { describe, expect, it } from 'vitest'
import { analyze, type Analysis } from '../src/lib/analyzer'
import { loadKPuzzle, stateOfTransformation } from '../src/lib/analyzer/cube'
import { FACE_COLORS, NO_MASK, renderDiagram, stickers } from '../src/lib/analyzer/diagram'
import { FACELETS } from '../src/lib/analyzer/facelets'
import { ALG_SETS, SET_ID } from '../src/lib/analyzer/sets'
import { aufVariants, compose, enumerateCases, invert } from '../src/lib/analyzer/cases'
import { caseIdFor, listedCases } from '../src/lib/server/case-ids'
import { useTestCaseIds } from './case-registry'
import { fraction } from '../src/lib/ui/format'
import { faceletTable } from '../scripts/gen-facelets.mjs'
import type { CubeState } from '../src/lib/analyzer/types'
import { at } from '../src/lib/at'

useTestCaseIds()

async function ok (input: string): Promise<Analysis> {
  const r = await analyze(input)
  if (!r.ok) throw new Error(`${input}: ${r.error}`)
  return r.analysis
}
/** A value the test relies on being there; fails the test if it isn't. */
function defined<T> (x: T | null | undefined): T {
  if (x == null) throw new Error('Expected a value.')
  return x
}
const setsOf = async (input: string): Promise<string[]> => (await ok(input)).sets.map((s) => s.name)

describe('notation', () => {
  it.each([
    ["R U R' U'", 'R U R′ U′'],
    ['R U R’ U′', 'R U R′ U′'],
    ["r U r'", 'Rw U Rw′'],
    ['r U', 'Rw U [x′]'],
    ["R2' U2", 'R2 U2'],
    ['R3', 'R′'],
    ['[R, U]', 'R U R′ U′'],
    ["(R U R' U')2", 'R U R′ U′ R U R′ U′'],
    ["R U R'  // a comment", 'R U R′']
  ])('%s → %s', async (input, canonical) => {
    expect((await ok(input)).canonical).toBe(canonical)
  })

  it.each(['', 'Q', '2R', 'R4', 'y', 'x y2', 'R U [R]', "R U R' ["])('rejects %j', async (input) => {
    expect((await analyze(input)).ok).toBe(false)
  })
})

describe('closing rotation', () => {
  it.each([
    ["y R U R'", 'y R U R′ [y′]'],
    ["R U R' y", 'R U R′'],
    ["y R U R' y", 'y R U R′ [y′]'],
    ["y R U R' y'", 'y R U R′ [y′]'],
    ["y R U R' [y]", 'y R U R′ [y′]'], // a wrong typed closing rotation is recomputed
    ["R U Rw'", 'R U Rw′ [x]'],
    ['M U', 'M U [x]'],
    ['E R', 'E R [y]'],
    ['S R', 'S R [z′]'],
    ["x' y2 R", 'x′ y2 R [y2 x]'] // fewest moves, then y before x before z
  ])('%s → %s', async (input, canonical) => {
    expect((await ok(input)).canonical).toBe(canonical)
  })

  it('always leaves the centers home', async () => {
    for (const input of ['Rw U Fw', 'x y z R', 'M E S', "Uw2 Dw' Bw"]) {
      const a = await ok(input)
      expect(a.netEffect.CENTERS.pieces).toEqual([0, 1, 2, 3, 4, 5])
    }
  })
})

describe('move count', () => {
  it.each([
    ['U2 U2 U', 1],
    ['M2 U2', 2],
    ["y R U R'", 3],
    ["R U R' U R U2 R' R U R' U R U2 R'", 11]
  ])('%s is %i STM', async (input, stm) => {
    expect((await ok(input)).stm).toBe(stm)
  })
})

describe('alg sets', () => {
  it.each([
    ["R U R'", ['F2L', 'ZBLS']],
    ["y R U R'", ['F2L']], // a different slot: ZBLS is FR only
    ["U R U' R'", ['F2L', 'ZBLS']],
    ["R' F R F'", ['F2L', 'ZBLS']], // inserts the FR pair while flipping two U edges
    ["R U R' L' U' L", ['F2L']], // two slots
    ["R U R' U R U2 R'", ['OLL', 'OCLL', 'ZBLL', 'COLL', 'CMLL']], // Sune
    ["F R U R' U' F'", ['OLL', 'EOLL', 'CMLL']],
    ["R U2 R2 U' R2 U' R2 U2 R", ['OLL', 'OCLL', 'ZBLL', 'COLL', 'CMLL']], // Pi: also permutes, so a ZBLL too
    ["R' D' R D R' D' R D U D' R' D R D' R' D R U'", ['OLL', 'OCLL', 'ZBLL', 'COLL', 'CMLL']], // pure twist: a ZBLL after an AUF
    ["F R U R' U' R U R' U' F'", ['OLL', 'EOLL', 'CMLL']],
    ["R U R' U' R' F R2 U' R' U' R U R' F'", ['PLL', 'CPLL', 'ZBLL', 'COLL', 'CMLL']], // T-perm
    ["R U R' F' R U R' U' R' F R2 U' R'", ['PLL', 'CPLL', 'ZBLL', 'COLL', 'CMLL']], // J-perm, no final AUF
    ["F' Rw U R' U' Rw' F R U2 Rw U R' U' Rw' F R F'", ['PLL', 'CPLL', 'ZBLL', 'COLL', 'CMLL']], // Joey's E-perm
    ["x' R U' R' D R U R' D' R U R' D R U' R' D'", ['PLL', 'CPLL', 'ZBLL', 'COLL', 'CMLL']], // common E-perm
    ["R2 U R U R' U' R' U' R' U R'", ['PLL', 'EPLL', 'ZBLL']], // Ua-perm
    ['M2 U M2 U2 M2 U M2', ['PLL', 'EPLL', 'ZBLL']], // H-perm
    ["R' U' R U' R' U2 R U R U R' U R U2 R' U'", ['PLL', 'EPLL', 'ZBLL']], // anti-Sune + Sune: an edge 3-cycle
    ["M' U' M2 U' M2 U' M' U2 M2", ['PLL', 'EPLL', 'ZBLL']], // Z-perm ending a U away from solved
    ['M2 U M2 U2 M2 U M2 U2', ['PLL', 'EPLL', 'ZBLL']], // H-perm + U2: corners need only an AUF
    ['U2 U2 U', []], // too short
    ['M2 U2', []], // too short, and breaks the cross
    ['F R F', []], // breaks the cross
    ["R U R' U' R U R' U' R U R' U' R U R' U' R U R' U' R U R' U'", []] // identity
  ])('%s → %j', async (input, sets) => {
    expect(await setsOf(input)).toEqual(sets)
  })

  it.each([
    ["M2 R U R' U R U2 R' M2", true], // allows DF/DB permutation
    ["M R U R' U R U2 R' M'", true], // allows edge flips and movement between U and M
    ["M U M' R U R' U R U2 R'", true], // preserves the blocks while solving a corner case
    ["M U M'", false], // corners need only an AUF
    ["M U M' U'", false], // edges only
    ["R U R'", false], // disturbs a block corner and edge
    ["R U R' U R U2 R' D", false] // disturbs the blocks
  ])('CMLL block preservation: %s → %s', async (input, matches) => {
    expect((await setsOf(input)).includes('CMLL')).toBe(matches)
  })

  it('lists sets in display order', () => {
    expect(ALG_SETS.map((s) => s.name)).toEqual(['F2L', 'ZBLS', 'OLL', 'EOLL', 'OCLL', 'PLL', 'CPLL', 'EPLL', 'ZBLL', 'COLL', 'CMLL'])
  })
})

describe('diagrams', () => {
  it("facelet table matches cubing.js's net", async () => {
    expect(await faceletTable()).toEqual(FACELETS)
  })

  const regular = () => 'regular' as const
  const face = (all: ReturnType<typeof stickers>, f: string): string[][] =>
    [0, 1, 2].map((r) => [0, 1, 2].map((c) => defined(all.find((s) => s.face === f && s.row === r && s.col === c)).fill))

  it('draws the pattern an alg makes on a solved cube', async () => {
    const a = await ok('R2 L2 U2 D2 F2 B2')
    const { U, D } = FACE_COLORS
    expect(face(stickers(a.netEffect, NO_MASK), 'U')).toEqual([[U, D, U], [D, U, D], [U, D, U]])
    const svg = renderDiagram(a.netEffect, NO_MASK, 'full', 'checkerboard')
    expect(svg.match(/<polygon /g)).toHaveLength(27)
  })

  it('shows a solved cube with uniform faces', async () => {
    const kp = await loadKPuzzle()
    const all = stickers(stateOfTransformation(kp.identityTransformation()), regular)
    for (const f of ['U', 'F', 'R', 'B', 'L', 'D']) expect(new Set(face(all, f).flat()).size).toBe(1)
  })

  it("after R, green is in U's right column (yellow top, green front)", async () => {
    const kp = await loadKPuzzle()
    const all = stickers(stateOfTransformation(kp.algToTransformation('R')), regular)
    const u = face(all, 'U')
    expect(u.map((row) => row[2])).toEqual(['#009b48', '#009b48', '#009b48'])
    expect(u.map((row) => row[0])).toEqual(['#ffd500', '#ffd500', '#ffd500'])
    expect(face(all, 'R')[0]).toEqual(['#ff5800', '#ff5800', '#ff5800']) // orange on the right
  })

  it("Sune's OLL diagram has one oriented corner", async () => {
    const svg = at((await ok("R U R' U R U2 R'")).sets, 0).diagram
    expect(svg.match(/#ffd500/g)).toHaveLength(9) // 4 edges + center + 1 corner on top, 3 corners on the sides
  })

  it('COLL shows corner colors and edge orientation, hiding edge permutation', async () => {
    const a = await ok("R U R' U R U2 R'")
    const coll = defined(ALG_SETS.find((s) => s.id === SET_ID.COLL))
    const all = stickers(a.caseState, coll.mask)
    for (const f of ['F', 'R', 'B', 'L']) {
      const row = at(face(all, f), 0)
      expect(row[1]).toBe('#9a9a9a')
      expect(row[0]).not.toBe('#9a9a9a')
      expect(row[2]).not.toBe('#9a9a9a')
    }
    const u = face(all, 'U')
    expect([at(u, 0)[1], at(u, 1)[0], at(u, 1)[1], at(u, 1)[2], at(u, 2)[1]])
      .toEqual(Array(5).fill('#ffd500'))
    expect(defined(a.sets.find((s) => s.id === SET_ID.COLL)).diagram).toContain('COLL case state')
  })

  it('CMLL shows corner colors with edges and the U center greyed out', async () => {
    const a = await ok("M2 R U R' U R U2 R' M2")
    const cmll = defined(ALG_SETS.find((s) => s.id === SET_ID.CMLL))
    const all = stickers(a.caseState, cmll.mask)
    for (const f of ['F', 'R', 'B', 'L']) {
      const row = at(face(all, f), 0)
      expect(row[1]).toBe('#9a9a9a')
      expect(row[0]).not.toBe('#9a9a9a')
      expect(row[2]).not.toBe('#9a9a9a')
    }
    const u = face(all, 'U')
    expect([at(u, 0)[1], at(u, 1)[0], at(u, 1)[1], at(u, 1)[2], at(u, 2)[1]])
      .toEqual(Array(5).fill('#9a9a9a'))
    expect(defined(a.sets.find((s) => s.id === SET_ID.CMLL)).diagram).toContain('CMLL case state')
  })

  it('two angles of the same case draw different diagrams', async () => {
    const a = at((await ok("R U R'")).sets, 0).diagram
    const b = at((await ok("y R U R'")).sets, 0).diagram
    expect(a).not.toBe(b)
  })
})

describe('cases', () => {
  it('composes and inverts like cubing.js, and U matches its U move', async () => {
    const kp = await loadKPuzzle()
    const t = (alg: string): CubeState => stateOfTransformation(kp.algToTransformation(alg))
    const strip = (s: CubeState): Pick<CubeState, 'EDGES' | 'CORNERS'> => ({ EDGES: s.EDGES, CORNERS: s.CORNERS })
    expect(strip(compose(t("R U R' F"), t('D2 L')))).toEqual(strip(t("R U R' F D2 L")))
    expect(strip(invert(t("R U R' F")))).toEqual(strip(t("F' R U' R'")))
    expect(strip(at(aufVariants(t('R')), 4))).toEqual(strip(t('U R')))
  })

  it.each([
    [SET_ID.OLL, 57, '1/216'],
    [SET_ID.EOLL, 3, '1/8'],
    [SET_ID.OCLL, 7, '1/27'],
    [SET_ID.PLL, 21, '1/72'],
    [SET_ID.CPLL, 2, '1/6'],
    [SET_ID.EPLL, 4, '1/12'],
    [SET_ID.ZBLL, 493, '1/1944'], // 472 ZBLL cases plus the 21 PLLs
    [SET_ID.COLL, 42, '1/162'],
    [SET_ID.CMLL, 42, '1/162'],
    [SET_ID.ZBLS, 302, '1/1193'] // 41 F2L cases, each with its edge orientations
  ] as const)('%s has %i cases and skips %s of the time', (id, count, skip) => {
    const r = defined(enumerateCases(id))
    expect(r.cases.length).toBe(count)
    expect(fraction(Math.round(r.skipProbability * r.total), r.total)).toBe(skip)
  })

  it("finds the H-perm 1 time in 72 and doesn't enumerate F2L", async () => {
    const h = defined((await ok('M2 U M2 U2 M2 U M2')).sets.find((s) => s.id === SET_ID.PLL))
    const r = defined(enumerateCases(SET_ID.PLL))
    const c = defined(r.cases.find((x) => x.key === h.caseKey))
    expect(fraction(c.states, r.total)).toBe('1/72')
    expect(enumerateCases(SET_ID.F2L)).toBeNull()
  })

  const caseOf = async (alg: string, set: string): Promise<string | undefined> => {
    const m = (await ok(alg)).sets.find((s) => s.id === set)
    // F2L's cases have stored ids only in a database: with none, a case's key tells two of them apart as well.
    if (m === undefined) return undefined
    return enumerateCases(set as typeof SET_ID.PLL) === null ? m.caseKey : caseIdFor(set, m.caseKey)
  }

  it('ignores pre- and post-AUF', async () => {
    const t = await caseOf("R U R' U' R' F R2 U' R' U' R U R' F'", SET_ID.PLL)
    expect(t).toBeTruthy()
    expect(await caseOf("U R U R' U' R' F R2 U' R' U' R U R' F' U2", SET_ID.PLL)).toBe(t)
    expect(await caseOf("U' R U R' U' R' F R2 U' R' U' R U R' F'", SET_ID.PLL)).toBe(t)
  })

  it('tells mirrors and different angles apart only where the set does', async () => {
    const sune = "R U R' U R U2 R'"; const antiSune = "L' U' L U' L' U2 L"; const ySune = "y R U R' U R U2 R' [y']"
    expect(await caseOf(sune, SET_ID.OLL)).not.toBe(await caseOf(antiSune, SET_ID.OLL))
    expect(await caseOf(sune, SET_ID.OLL)).toBe(await caseOf(ySune, SET_ID.OLL)) // a y is an AUF for OLL
    expect(await caseOf("R U R'", SET_ID.F2L)).not.toBe(await caseOf("y R U R' [y']", SET_ID.F2L)) // different slot
    expect(await caseOf("R U R'", SET_ID.ZBLS)).toBe(await caseOf("U R U R'", SET_ID.ZBLS)) // a pre-AUF moves the pair
  })

  it('tells ZBLS cases apart by edge orientation alone', async () => {
    // Same F2L case, different U edges to orient; and a U-perm afterward changes nothing ZBLS sees.
    expect(await caseOf("R U R'", SET_ID.F2L)).toBe(await caseOf("R U R' F R U R' U' F'", SET_ID.F2L))
    expect(await caseOf("R U R'", SET_ID.ZBLS)).not.toBe(await caseOf("R U R' F R U R' U' F'", SET_ID.ZBLS))
    expect(await caseOf("R U R'", SET_ID.ZBLS)).toBe(await caseOf("R U R' R2 U R U R' U' R' U' R' U R'", SET_ID.ZBLS))
  })

  it('gives Sune the same COLL and OLL case whatever the edges do', async () => {
    // Sune and Sune + U-perm differ only in edge permutation, which COLL ignores.
    const a = await caseOf("R U R' U R U2 R'", SET_ID.COLL)
    const b = await caseOf("R U R' U R U2 R' R2 U R U R' U' R' U' R' U R'", SET_ID.COLL)
    expect(a).toBe(b)
    expect(await caseOf("R U R' U R U2 R'", SET_ID.ZBLL)).not.toBe(await caseOf("R U R' U R U2 R' R2 U R U R' U' R' U' R' U R'", SET_ID.ZBLL))
  })

  it('gives an alg with a post-AUF the same case as without', async () => {
    const z = "M' U' M2 U' M2 U' M' U2 M2"
    expect(await caseOf(z, SET_ID.EPLL)).toBeTruthy()
    expect(await caseOf(z, SET_ID.EPLL)).toBe(await caseOf(`${z} U'`, SET_ID.EPLL))
  })

  it('has every listed case under an id, each case keyed once, and works none out', () => {
    for (const set of ALG_SETS) {
      const cases = listedCases(set.id)
      if (cases === null) continue
      expect(new Set(cases.map((c) => c.key)).size).toBe(cases.length)
      for (const c of cases) expect(c.id).toBe(caseIdFor(set.id, c.key))
    }
    // An id nobody stored is not made up from the key: asking for one is an error.
    expect(() => caseIdFor(SET_ID.PLL, 'not a key')).toThrow(/No id is stored/)
    expect(() => caseIdFor(SET_ID.F2L, 'unknown')).toThrow(/No id is stored/)
  })
})
