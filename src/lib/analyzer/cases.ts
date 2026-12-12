// Layer 2: case identification (see "Cases" in docs/design-spec.md).
//
// A set's cases come from two things it already has: its diagram mask and the
// rule that pre- and post-AUF don't change the case. Two case states are the
// same case of a set when some pre- and post-AUF makes their masked diagrams
// identical. Nothing here names a case; names are community aliases.
import { ALG_SETS, SET_ID, type AlgSetDefinition, type AlgSetId, type AlgSetName, type Mask, isUPiece } from './sets'
import type { CubeState, OrbitState } from './types'
import { at } from '../at'

type Orbit = 'EDGES' | 'CORNERS'
const ORBITS: readonly Orbit[] = ['EDGES', 'CORNERS']

// cubing.js's U move (checked against KPuzzle in tests/analyzer.test.ts).
const U_PERM: Record<Orbit, number[]> = {
  EDGES: [1, 2, 3, 0, 4, 5, 6, 7, 8, 9, 10, 11],
  CORNERS: [1, 2, 3, 0, 4, 5, 6, 7]
}

/** `a` then `b`, as cubing.js composes transformations (and applies them to patterns). */
export function compose (a: CubeState, b: CubeState): CubeState {
  const orbit = (name: Orbit, n: number): OrbitState => ({
    pieces: b[name].pieces.map((p) => at(a[name].pieces, p)),
    orientation: b[name].pieces.map((p, i) => (at(a[name].orientation, p) + at(b[name].orientation, i)) % n)
  })
  // Centers stay home in everything this module handles.
  return { EDGES: orbit('EDGES', 2), CORNERS: orbit('CORNERS', 3), CENTERS: a.CENTERS }
}

export function invert (t: CubeState): CubeState {
  const orbit = (name: Orbit, n: number): OrbitState => {
    const pieces: number[] = []
    const orientation: number[] = []
    t[name].pieces.forEach((p, i) => {
      pieces[p] = i
      orientation[p] = (n - at(t[name].orientation, i)) % n
    })
    return { pieces, orientation }
  }
  return { EDGES: orbit('EDGES', 2), CORNERS: orbit('CORNERS', 3), CENTERS: t.CENTERS }
}

const IDENTITY: CubeState = {
  EDGES: { pieces: [...Array(12).keys()], orientation: Array(12).fill(0) },
  CORNERS: { pieces: [...Array(8).keys()], orientation: Array(8).fill(0) },
  CENTERS: { pieces: [...Array(6).keys()], orientation: Array(6).fill(0) }
}
const U: CubeState = {
  EDGES: { pieces: U_PERM.EDGES, orientation: Array(12).fill(0) },
  CORNERS: { pieces: U_PERM.CORNERS, orientation: Array(8).fill(0) },
  CENTERS: IDENTITY.CENTERS
}
const U_TURNS: CubeState[] = [IDENTITY]
for (let i = 1, turn = IDENTITY; i < 4; i++) {
  turn = compose(turn, U)
  U_TURNS.push(turn)
}

/**
 * The case states of `U^a alg U^b` for every a and b. With the alg's case
 * state S = alg⁻¹ applied to solved, that is U^-b, then S, then U^-a.
 */
export function aufVariants (caseState: CubeState): CubeState[] {
  const out: CubeState[] = []
  for (const before of U_TURNS) for (const after of U_TURNS) out.push(compose(compose(before, caseState), after))
  return out
}

/** What the set's diagram shows of a case state, as a string. Equal strings draw the same picture. */
export function maskedView (state: CubeState, mask: Mask): string {
  return ORBITS.map((orbit) =>
    state[orbit].pieces.map((p, slot) => {
      const o = at(state[orbit].orientation, slot)
      const m = mask(orbit, p)
      if (m === 'dim') return '.'
      if (m === 'top-only') return isUPiece(orbit, p) ? `u${o}` : '.'
      return `${p.toString(16)}${o}`
    }).join('')
  ).join('|')
}

export interface CaseKey {
  /** The smallest masked view over all 16 AUF variants: the case's definition. */
  key: string
  /** The AUF variant that produced `key`: the case's canonical diagram. */
  representative: CubeState
}

export function caseKeyFromVariants (variants: readonly CubeState[], mask: Mask): CaseKey {
  let best: CaseKey | undefined
  for (const v of variants) {
    const key = maskedView(v, mask)
    if ((best == null) || key < best.key) best = { key, representative: v }
  }
  if (best === undefined) throw new Error('No variants to choose a case key from.')
  return best
}

const SEED = new Map<string, AlgSetName>((Object.entries(SET_ID) as Array<[AlgSetName, AlgSetId]>).map(([name, id]) => [id, name]))

/**
 * A case's id: cyrb53 in base 36 of its set's seed and its key. The seed is the
 * name the set had when it was its own id (the key of `SET_ID`), so it never
 * follows the set's id or name, and the ids that exist stay exactly as they were
 * assigned. This formula is frozen: changing it, the seeds or the masks would
 * change ids that pages are already known by. The cases of a set the engine
 * lists are registered as pages by a migration, and an unlisted set's (F2L) when
 * the first alg solving one is added; ids for cases of user-defined sets, once
 * they exist (#7, #8), will be assigned at random when each case is created.
 */
export function caseIdOf (setId: AlgSetId, key: string): string {
  const s = `${SEED.get(setId) ?? setId}:${key}`
  let h1 = 0xdeadbeef; let h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return n.toString(36).padStart(8, '0').slice(-8)
}

/** The solved state as a set's diagrams draw it: the canonical AUF of what a skip looks like. */
export function skipState (set: AlgSetDefinition): CubeState {
  return caseKeyFromVariants(aufVariants(IDENTITY), set.mask).representative
}

/** True when some pre- and post-AUF of the alg passes the set's predicate. */
export function matchesUpToAuf (set: AlgSetDefinition, variants: readonly CubeState[]): boolean {
  return variants.some((v) => set.matches(invert(v)))
}

/**
 * The case of `set` an alg solves, or null when it isn't in the set. An alg is
 * in a set when some pre- and post-AUF of it passes the set's predicate and its
 * masked diagram isn't already solved up to AUF. So a Z-perm that ends a U
 * turn away from solved is an EPLL, and an H-perm followed by U2 isn't a CPLL.
 */
export function memberCase (set: AlgSetDefinition, variants: readonly CubeState[]): { id: string, key: string } | null {
  return matchesUpToAuf(set, variants) ? identifyCase(set, variants) : null
}

/** Which case of `set` this case state is, or null when the masked diagram is solved up to AUF. */
export function identifyCase (set: AlgSetDefinition, variants: readonly CubeState[]): { id: string, key: string } | null {
  const { key } = caseKeyFromVariants(variants, set.mask)
  if (key === solvedKey(set)) return null
  return { id: caseIdOf(set.id, key), key }
}

const solvedKeys = new Map<AlgSetId, string>()
function solvedKey (set: AlgSetDefinition): string {
  let k = solvedKeys.get(set.id)
  if (k === undefined) solvedKeys.set(set.id, (k = caseKeyFromVariants(aufVariants(IDENTITY), set.mask).key))
  return k
}

// ---- Enumerating every case of a last-layer set ----

export interface CaseInfo {
  id: string
  key: string
  representative: CubeState
  /** States in this case: last-layer states, or last-slot and last-layer states. */
  states: number
  /** Chance of this case, given you're at this step: states / (states of every case + the skip). */
  probability: number
}

export interface SetCases {
  setId: AlgSetId
  cases: CaseInfo[]
  /** States at this step: every case's states plus the skip's. */
  total: number
  /** Chance the step is already solved, up to AUF. */
  skipProbability: number
}

function permutations (n: number): number[][] {
  if (n === 0) return [[]]
  return permutations(n - 1).flatMap((p) => Array.from({ length: n }, (_, i) => [...p.slice(0, i), n - 1, ...p.slice(i)]))
}
const parity = (p: number[]): number => {
  let swaps = 0
  const seen = new Set<number>()
  for (let i = 0; i < p.length; i++) {
    if (seen.has(i)) continue
    let len = 0
    for (let j = i; !seen.has(j); j = at(p, j)) { seen.add(j); len++ }
    swaps += len - 1
  }
  return swaps % 2
}
function orientations (count: number, mod: number): number[][] {
  // Every assignment to `count` pieces whose sum is 0 mod `mod`.
  let out: number[][] = [[]]
  for (let i = 0; i < count - 1; i++) out = out.flatMap((o) => Array.from({ length: mod }, (_, v) => [...o, v]))
  return out.map((o) => [...o, (mod - (o.reduce((a, b) => a + b, 0) % mod)) % mod])
}

/** Every legal case state with the first two layers solved: 62,208 of them. */
function * lastLayerStates (): Generator<CubeState> {
  const perms = permutations(4)
  const eos = orientations(4, 2)
  const cos = orientations(4, 3)
  for (const ep of perms) {
    for (const cp of perms) {
      if (parity(ep) !== parity(cp)) continue
      for (const eo of eos) {
        for (const co of cos) {
          yield {
            EDGES: { pieces: [...ep, ...IDENTITY.EDGES.pieces.slice(4)], orientation: [...eo, ...Array(8).fill(0)] },
            CORNERS: { pieces: [...cp, 4, 5, 6, 7], orientation: [...co, 0, 0, 0, 0] },
            CENTERS: IDENTITY.CENTERS
          }
        }
      }
    }
  }
}

interface Orbit16 { variants: CubeState[], size: number }
let llOrbits: Orbit16[] | undefined

/** Last-layer states grouped by AUF: each group is one case of the whole last layer. */
function lastLayerOrbits (): Orbit16[] {
  if (llOrbits != null) return llOrbits
  const full = (s: CubeState): string => maskedView(s, () => 'regular')
  const seen = new Set<string>()
  llOrbits = []
  for (const s of lastLayerStates()) {
    if (seen.has(full(s))) continue
    const variants = aufVariants(s)
    const distinct = new Set(variants.map(full))
    distinct.forEach((k) => seen.add(k))
    llOrbits.push({ variants, size: distinct.size })
  }
  return llOrbits
}

// The FR slot and the U-layer slots its pair can sit in.
const LS_EDGE_SLOTS = [0, 1, 2, 3, 8]
const LS_CORNER_SLOTS = [0, 1, 2, 3, 4]
/** Full states behind each last-slot state below: U edge order, U corner order and twist, halved for parity. */
const LS_HIDDEN_STATES = (24 * 24 * 27) / 2

/**
 * One state for each way the FR pair and the U edges' orientation can look
 * with the cross and three slots solved: 1,200 of them. U corners and U edge
 * permutation are filled in arbitrarily (but legally), so this only suits a
 * set whose mask and predicate ignore them, like ZBLS. Each stands for
 * LS_HIDDEN_STATES full states.
 */
function * lastSlotStates (): Generator<CubeState> {
  for (const edgeSlot of LS_EDGE_SLOTS) {
    for (const eo of orientations(5, 2)) {
      for (const cornerSlot of LS_CORNER_SLOTS) {
        for (let twist = 0; twist < 3; twist++) {
          const edges = { pieces: [...IDENTITY.EDGES.pieces], orientation: Array<number>(12).fill(0) }
          const uEdges = [0, 1, 2, 3]
          LS_EDGE_SLOTS.forEach((slot, i) => {
            edges.pieces[slot] = slot === edgeSlot ? 8 : at(uEdges, 0)
            if (slot !== edgeSlot) uEdges.shift()
            edges.orientation[slot] = at(eo, i)
          })
          const corners = { pieces: [...IDENTITY.CORNERS.pieces], orientation: Array<number>(8).fill(0) }
          const uSlots = LS_CORNER_SLOTS.filter((slot) => slot !== cornerSlot)
          corners.pieces[cornerSlot] = 4
          corners.orientation[cornerSlot] = twist
          uSlots.forEach((slot, i) => { corners.pieces[slot] = i })
          corners.orientation[at(uSlots, 0)] = (3 - twist) % 3
          if (parity(edges.pieces) !== parity(corners.pieces)) {
            [corners.pieces[at(uSlots, 0)], corners.pieces[at(uSlots, 1)]] = [at(corners.pieces, at(uSlots, 1)), at(corners.pieces, at(uSlots, 0))]
          }
          yield { EDGES: edges, CORNERS: corners, CENTERS: IDENTITY.CENTERS }
        }
      }
    }
  }
}

let lsOrbits: Orbit16[] | undefined
function lastSlotOrbits (): Orbit16[] {
  lsOrbits ??= [...lastSlotStates()].map((s) => ({ variants: aufVariants(s), size: LS_HIDDEN_STATES }))
  return lsOrbits
}

const orbitsOf = (space: 'last-layer' | 'last-slot'): Orbit16[] => space === 'last-layer' ? lastLayerOrbits() : lastSlotOrbits()

const setCaseCache = new Map<AlgSetId, SetCases>()

/**
 * Every case of a set whose cases all live in the last layer, or the last slot
 * and last layer, worked out from the set's predicate and mask alone. A case
 * belongs to the set when any of its states does. F2L returns null: its states
 * are too many to list, so its cases appear only once someone adds an alg for them.
 */
export function enumerateCases (setId: AlgSetId): SetCases | null {
  const set = ALG_SETS.find((s) => s.id === setId)
  if (set?.space == null) return null
  const cached = setCaseCache.get(setId)
  if (cached != null) return cached

  const skip = solvedKey(set)
  const byKey = new Map<string, { representative: CubeState, states: number, member: boolean }>()
  for (const o of orbitsOf(set.space)) {
    const { key, representative } = caseKeyFromVariants(o.variants, set.mask)
    const member = matchesUpToAuf(set, o.variants)
    const entry = byKey.get(key)
    if (entry != null) {
      entry.states += o.size
      entry.member ||= member
    } else {
      byKey.set(key, { representative, states: o.size, member })
    }
  }
  const skipStates = byKey.get(skip)?.states ?? 0
  const members = [...byKey].filter(([key, e]) => e.member && key !== skip)
  const total = skipStates + members.reduce((n, [, e]) => n + e.states, 0)
  const cases = members
    .map(([key, e]) => ({ id: caseIdOf(setId, key), key, representative: e.representative, states: e.states, probability: e.states / total }))
    .sort((a, b) => b.states !== a.states ? b.states - a.states : a.key < b.key ? -1 : 1)
  const result = { setId, cases, total, skipProbability: skipStates / total }
  setCaseCache.set(setId, result)
  return result
}

// ---- Case groups ----

const groupCache = new Map<string, ReadonlyMap<string, string | null>>()

/**
 * Which case of `groupSetId` each case of `setId` makes, by case id; null when
 * it's the grouping set's skip. Only the states the grouping set can face (its
 * cases and its skip) say which: CMLL ignores edges that OCLL needs oriented,
 * so a CMLL case's group is read from its states that have them oriented.
 * Throws unless every case lands in exactly one group.
 */
export function caseGroupIds (setId: AlgSetId, groupSetId: AlgSetId): ReadonlyMap<string, string | null> {
  const cacheKey = `${setId}/${groupSetId}`
  const cached = groupCache.get(cacheKey)
  if (cached != null) return cached

  const set = ALG_SETS.find((s) => s.id === setId)
  const groupSet = ALG_SETS.find((s) => s.id === groupSetId)
  const all = enumerateCases(setId)
  if (set?.space == null || groupSet == null || all == null) throw new Error(`${setId} can't be grouped by ${groupSetId}.`)
  const caseIds = new Map(all.cases.map((c) => [c.key, c.id]))
  const skip = solvedKey(groupSet)
  const found = new Map<string, string | null>()
  for (const o of orbitsOf(set.space)) {
    const { key: groupKey } = caseKeyFromVariants(o.variants, groupSet.mask)
    if (groupKey !== skip && !matchesUpToAuf(groupSet, o.variants)) continue
    const id = caseIds.get(caseKeyFromVariants(o.variants, set.mask).key)
    if (id === undefined) continue
    const group = groupKey === skip ? null : caseIdOf(groupSetId, groupKey)
    if (found.has(id) && found.get(id) !== group) throw new Error(`${setId} case ${id} is in two ${groupSetId} groups.`)
    found.set(id, group)
  }
  const missing = all.cases.find((c) => !found.has(c.id))
  if (missing !== undefined) throw new Error(`${setId} case ${missing.id} is in no ${groupSetId} group.`)
  groupCache.set(cacheKey, found)
  return found
}
