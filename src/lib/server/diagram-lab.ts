// The cases the diagram lab (/diagram-test) draws: every case of every set,
// each set's curated sample, and the Mixed sample of the #48 mockups. Server
// only, since F2L's cases come from the database as on the F2L set page.
import type postgres from 'postgres'
import { analyze } from '../analyzer'
import { aufVariants, caseKeyFromVariants, enumerateCases, maskedView } from '../analyzer/cases'
import { caseIdFor, listedCases } from './case-ids'
import { NO_MASK, stickerKeys, type StickerColor } from '../analyzer/diagram'
import { ALG_SETS, SET_ID, type AlgSetDefinition, type AlgSetName, type Mask } from '../analyzer/sets'
import type { CubeState, Face } from '../analyzer/types'
import { at } from '../at'
import { sortByName } from '../case-names'
import { CASE_NAMES } from '../../../scripts/data/case-names'
import { algsInSet } from './sets'
import { caseNaming } from './case-pages'

export interface LabCase {
  id: string
  /** The case's name on the site, else the sample's own label, else its id. */
  name: string
  /** The set's name, which is what the lab's own settings and diagrams know it by. */
  set: AlgSetName | null
  view: 'full' | 'last-layer'
  /** One character per sticker position (see LabData.positions): a face, or M for masked. */
  colors: string
}
export interface LabSet {
  id: AlgSetName | 'Mixed'
  name: string
  /** Every case, sorted by name as on the set page. */
  cases: LabCase[]
  /** Indexes into `cases`: the curated sample, in order. */
  sample: number[]
}
export interface LabData {
  positions: Array<[Face, number, number]>
  sets: LabSet[]
}

const IDENTITY: CubeState = {
  EDGES: { pieces: [...Array(12).keys()], orientation: Array<number>(12).fill(0) },
  CORNERS: { pieces: [...Array(8).keys()], orientation: Array<number>(8).fill(0) },
  CENTERS: { pieces: [...Array(6).keys()], orientation: Array<number>(6).fill(0) }
}
const POSITIONS = stickerKeys(IDENTITY, NO_MASK).map((k): [Face, number, number] => [k.face, k.row, k.col])
const colorsOf = (state: CubeState, mask: Mask): string => stickerKeys(state, mask).map((k) => k.color).join('')

const setDef = (name: AlgSetName): AlgSetDefinition => {
  const s = ALG_SETS.find((x) => x.id === SET_ID[name])
  if (s === undefined) throw new Error(`No set ${name}`)
  return s
}

async function stateOf (alg: string): Promise<CubeState> {
  const r = await analyze(alg)
  if (!r.ok) throw new Error(`${alg}: ${r.error}`)
  return r.analysis.caseState
}
/** The case of a set that an alg solves. */
async function caseOfAlg (set: AlgSetName, alg: string): Promise<string> {
  const r = await analyze(alg)
  if (!r.ok) throw new Error(`${alg}: ${r.error}`)
  const key = r.analysis.sets.find((s) => s.id === SET_ID[set])?.caseKey
  if (key === undefined) throw new Error(`${alg} doesn't solve a ${set} case.`)
  return caseIdFor(SET_ID[set], key)
}

// ---- Grouping cases ----

/** The case key under another mask: two cases with equal keys look the same there. */
const keyUnder = (rep: CubeState, mask: Mask): string => caseKeyFromVariants(aufVariants(rep), mask).key
const CORNER_ORIENTATION: Mask = (orbit) => (orbit === 'CORNERS' ? 'top-only' : 'dim')
const CORNERS_ONLY: Mask = (orbit) => (orbit === 'CORNERS' ? 'regular' : 'dim')

// Corner-orientation shapes, by an alg that shows each.
const SHAPES = {
  Pi: 'R U2 R2 U′ R2 U′ R2 U2 R',
  U: 'R2 D R′ U2 R D′ R′ U2 R′',
  H: 'R U R′ U R U′ R′ U R U2 R′',
  Sune: 'R U R′ U R U2 R′'
}

// ---- Left-right mirrors (for F2L) ----

// Each sticker's center in 3D: x from L to R, y from D to U, z from B to F.
function point (face: Face, row: number, col: number): [number, number, number] {
  switch (face) {
    case 'U': return [col - 1, 1.5, row - 1]
    case 'D': return [col - 1, -1.5, 1 - row]
    case 'F': return [col - 1, 1 - row, 1.5]
    case 'B': return [1 - col, 1 - row, -1.5]
    case 'R': return [1.5, 1 - row, 1 - col]
    case 'L': return [-1.5, 1 - row, col - 1]
  }
}
// The three-quarter view looks at the front-right edge, so its left-right mirror
// reflects the cube in the plane x = z, swapping F with R and B with L.
const MIRROR_FACE: Record<StickerColor, StickerColor> = { U: 'U', D: 'D', F: 'R', R: 'F', B: 'L', L: 'B', M: 'M' }
const MIRROR_POSITION: number[] = (() => {
  const index = new Map(POSITIONS.map(([f, r, c], i) => [point(f, r, c).join(','), i]))
  return POSITIONS.map(([f, r, c]) => {
    const [x, y, z] = point(f, r, c)
    const i = index.get([z, y, x].join(','))
    if (i === undefined) throw new Error(`No mirror for ${f}${r},${c}`)
    return i
  })
})()
function mirror (colors: string): string {
  const out = Array<string>(colors.length)
  MIRROR_POSITION.forEach((to, from) => { out[to] = MIRROR_FACE[colors[from] as StickerColor] })
  return out.join('')
}

// ---- Samples ----

const PLL_SAMPLE: Array<[string, string]> = [
  ['Ga', 'R2 U R′ U R′ U′ R U′ R2 U′ D R′ U R D′'],
  ['Gb', 'R′ U′ R U D′ R2 U R′ U R U′ R U′ R2 D'],
  ['Gc', 'R2 U′ R U′ R U R′ U R2 U D′ R U′ R′ D'],
  ['Gd', 'R U R′ U′ D R2 U′ R U′ R′ U R′ U R2 D′'],
  ['Ja', 'R′ U L′ U2 R U′ R′ U2 R L'],
  ['Jb', 'R U R′ F′ R U R′ U′ R′ F R2 U′ R′'],
  ['Ra', 'R U′ R′ U′ R U R D R′ U′ R D′ R′ U2 R′'],
  ['Rb', 'R2 F R U R U′ R′ F′ R U2 R′ U2 R'],
  ['E', 'x′ R U′ R′ D R U R′ D′ R U R′ D R U′ R′ D′ x']
]
const OLL_SAMPLE = [7, 8, 9, 10, 13, 14, 1, 21, 45]

// The mockups' 11 columns.
export const MIXED: Array<{ name: string, alg: string, set: AlgSetName | null }> = [
  { name: 'T', alg: 'R U R′ U′ R′ F R2 U′ R′ U′ R U R′ F′', set: 'PLL' },
  { name: 'Jb', alg: 'R U R′ F′ R U R′ U′ R′ F R2 U′ R′', set: 'PLL' },
  { name: 'Y', alg: 'F R U′ R′ U′ R U R′ F′ R U R′ U′ R′ F R F′', set: 'PLL' },
  { name: 'Ga', alg: 'R2 U R′ U R′ U′ R U′ R2 U′ D R′ U R D′', set: 'PLL' },
  { name: 'E', alg: 'x′ R U′ R′ D R U R′ D′ R U R′ D R U′ R′ D′ x', set: 'PLL' },
  { name: 'Sune', alg: 'R U R′ U R U2 R′', set: 'OLL' },
  { name: 'OLL 45', alg: 'F R U R′ U′ F′', set: 'OLL' },
  { name: 'ZBLL', alg: 'R U R′ U R U2 R′ U R′ U′ R U′ R′ U2 R', set: 'ZBLL' },
  { name: 'CMLL H', alg: 'R U2 R′ U′ R U R′ U′ R U′ R′', set: 'CMLL' },
  { name: 'F2L', alg: 'U R U′ R′', set: 'F2L' },
  { name: 'Checker', alg: 'M2 E2 S2', set: null }
]

/** A case of a set: its id and canonical state. */
export interface RawCase { id: string, rep: CubeState }
type Raw = RawCase

/** Indexes of the cases with these ids, in this order; missing ones are skipped. */
const indexes = (cases: Array<{ id: string }>, ids: Array<string | undefined>): number[] =>
  ids.flatMap((id) => { const i = cases.findIndex((c) => c.id === id); return i >= 0 ? [i] : [] })

/**
 * A set's curated sample: case ids in order, labels for the cases it names, and
 * the states to draw cases of one family in, turned (by AUF) to line up with
 * the family's first case, so what they share is drawn the same way.
 */
export async function curatedSample (set: AlgSetDefinition, raws: RawCase[]): Promise<{ ids: string[], labels: Map<string, string>, reps: Map<string, CubeState> }> {
  const labels = new Map<string, string>()
  const reps = new Map<string, CubeState>()
  const ids = (await curated(set, raws, labels, reps)).map((i) => at(raws, i).id)
  return { ids, labels, reps }
}

/** Turn each case of a family to the AUF whose view under `mask` matches the first case's. */
function align (family: Raw[], mask: Mask, reps: Map<string, CubeState>): void {
  const first = family[0]
  if (first === undefined) return
  const view = maskedView(first.rep, mask)
  for (const r of family.slice(1)) {
    const v = aufVariants(r.rep).find((x) => maskedView(x, mask) === view)
    if (v !== undefined) reps.set(r.id, v)
  }
}

async function curated (set: AlgSetDefinition, raws: Raw[], labels: Map<string, string>, reps: Map<string, CubeState>): Promise<number[]> {
  const cases = raws
  const ids = raws.map((r) => r.id)
  if (raws.length <= 9) return indexes(cases, ids)
  switch (set.id) {
    case SET_ID.PLL: {
      const found = await Promise.all(PLL_SAMPLE.map(async ([label, alg]) => { const id = await caseOfAlg('PLL', alg); labels.set(id, label); return id }))
      return indexes(cases, found)
    }
    case SET_ID.OLL:
      return indexes(cases, await Promise.all(OLL_SAMPLE.map(async (n) => {
        const entry = CASE_NAMES.find((e) => e.set === 'OLL' && e.name === `OLL ${n}`)
        if (entry === undefined) throw new Error(`No alg for OLL ${n}`)
        const id = await caseOfAlg('OLL', entry.alg)
        labels.set(id, entry.name)
        return id
      })))
    case SET_ID.COLL:
    case SET_ID.CMLL: {
      // Three Pi and three U cases (same corner orientation, different permutation), two H, one Sune.
      const shape = new Map(await Promise.all(Object.entries(SHAPES).map(async ([name, alg]) => [keyUnder(await stateOf(alg), CORNER_ORIENTATION), name] as const)))
      const of = (name: string, n: number): Raw[] => {
        const family = raws.filter((r) => shape.get(keyUnder(r.rep, CORNER_ORIENTATION)) === name).slice(0, n)
        align(family, CORNER_ORIENTATION, reps)
        return family
      }
      return indexes(cases, [...of('Pi', 3), ...of('U', 3), ...of('H', 2), ...of('Sune', 1)].map((r) => r.id))
    }
    case SET_ID.ZBLL: {
      // Six cases with one COLL case's corners, then one each from three other shapes.
      const shape = new Map(await Promise.all(Object.entries(SHAPES).map(async ([name, alg]) => [keyUnder(await stateOf(alg), CORNER_ORIENTATION), name] as const)))
      const byCorners = new Map<string, Raw[]>()
      for (const r of raws) { const k = keyUnder(r.rep, CORNERS_ONLY); byCorners.set(k, [...byCorners.get(k) ?? [], r]) }
      const group = [...byCorners.values()].find((g) => g.length >= 6 && shape.get(keyUnder(at(g, 0).rep, CORNER_ORIENTATION)) === 'Sune') ?? []
      align(group.slice(0, 6), CORNERS_ONLY, reps)
      const others = ['Pi', 'H', 'U'].map((name) => raws.find((r) => shape.get(keyUnder(r.rep, CORNER_ORIENTATION)) === name)?.id)
      return indexes(cases, [...group.slice(0, 6).map((r) => r.id), ...others])
    }
    case SET_ID.ZBLS: {
      // Six cases of one F2L case that differ only in the last layer's edge orientation, then three other F2L cases.
      const f2l = setDef('F2L').mask
      const groups = new Map<string, Raw[]>()
      for (const r of raws) { const k = keyUnder(r.rep, f2l); groups.set(k, [...groups.get(k) ?? [], r]) }
      const list = [...groups.values()]
      const big = list.find((g) => g.length >= 6) ?? []
      align(big.slice(0, 6), f2l, reps)
      return indexes(cases, [...big.slice(0, 6).map((r) => r.id), ...list.filter((g) => g !== big).slice(0, 3).map((g) => at(g, 0).id)])
    }
    case SET_ID.F2L: {
      // Three mirror pairs, then three cases with no mirror among those chosen.
      const variants = new Map(raws.map((r) => [r.id, new Set(aufVariants(r.rep).map((v) => colorsOf(v, set.mask)))]))
      const used = new Set<string>()
      const pairs: string[] = []
      for (const r of raws) {
        if (pairs.length >= 6 || used.has(r.id)) continue
        const m = mirror(colorsOf(r.rep, set.mask))
        const partner = raws.find((o) => o.id !== r.id && !used.has(o.id) && variants.get(o.id)?.has(m) === true)
        if (partner === undefined) continue
        // Draw the partner as the first case's mirror image.
        const v = aufVariants(partner.rep).find((x) => colorsOf(x, set.mask) === m)
        if (v !== undefined) reps.set(partner.id, v)
        pairs.push(r.id, partner.id)
        used.add(r.id).add(partner.id)
      }
      const rest = raws.filter((r) => !used.has(r.id)).slice(0, 9 - pairs.length).map((r) => r.id)
      return indexes(cases, [...pairs, ...rest])
    }
    default:
      return indexes(cases, ids.slice(0, 9))
  }
}

/** A set's cases, with their stored ids: the ones the engine lists, or (for F2L) the cases of the algs that solve them, which are given as their states and the ids they're stored by. */
export function setCases (set: AlgSetDefinition, algCases: Array<{ state: CubeState, id: string }> = []): RawCase[] {
  const all = listedCases(set.id)
  if (all !== null) return all.map((c) => ({ id: c.id, rep: c.representative }))
  const byId = new Map<string, CubeState>()
  for (const { state, id } of algCases) {
    if (!byId.has(id)) byId.set(id, caseKeyFromVariants(aufVariants(state), set.mask).representative)
  }
  return [...byId].map(([id, rep]) => ({ id, rep }))
}

/** The lab's view of a case. */
export const labCase = (set: AlgSetDefinition, raw: RawCase, name = raw.id): LabCase =>
  ({ id: raw.id, name, set: set.name as AlgSetName, view: set.view, colors: colorsOf(raw.rep, set.mask) })

/** Everything the lab draws. */
export async function labData (sql: postgres.Sql): Promise<LabData> {
  const { names } = await caseNaming(sql, ALG_SETS.map((s) => s.id))
  const sets: LabSet[] = []
  for (const set of ALG_SETS) {
    const raws = setCases(set, enumerateCases(set.id) === null ? (await algsInSet(sql, set.id)).map((m) => ({ state: m.caseState, id: m.membership.caseId })) : [])
    const { ids: sampleIds, labels, reps } = await curatedSample(set, raws)
    const cases = sortByName(raws.map((r) => labCase(set, { id: r.id, rep: reps.get(r.id) ?? r.rep }, names.get(`${set.id}/${r.id}`) ?? labels.get(r.id) ?? r.id)), (c) => (c.name !== c.id ? c.name : null))
    sets.push({ id: set.name as AlgSetName, name: set.name, cases, sample: indexes(cases, sampleIds) })
  }
  const mixed: LabCase[] = []
  for (const m of MIXED) {
    const state = await stateOf(m.alg)
    const def = m.set !== null ? setDef(m.set) : null
    mixed.push({ id: m.name, name: m.name, set: m.set, view: def?.view ?? 'full', colors: colorsOf(state, def?.mask ?? NO_MASK) })
  }
  sets.push({ id: 'Mixed', name: 'Mixed', cases: mixed, sample: mixed.map((_, i) => i) })
  return { positions: POSITIONS, sets }
}
