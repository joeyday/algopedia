// Layer 1: alg-set predicates on an alg's net effect (see "Layer 1" in
// docs/design-spec.md). A predicate says only what the alg preserves and what
// it orients or permutes, never which case it solves.
import type { CubeState, OrbitState } from './types'

export type AlgSetId = 'F2L' | 'ZBLS' | 'OLL' | 'EOLL' | 'OCLL' | 'PLL' | 'CPLL' | 'EPLL' | 'ZBLL' | 'COLL' | 'CMLL'

/** How a diagram treats a piece, chosen by the piece's identity (home slot). */
export type PieceMask = 'regular' | 'dim' | 'top-only'
export type Mask = (orbit: 'EDGES' | 'CORNERS', piece: number) => PieceMask

export interface AlgSetDefinition {
  id: AlgSetId
  name: string
  /** True when the net effect (centers already home) belongs to this set. */
  matches: (net: CubeState) => boolean
  view: 'full' | 'last-layer'
  mask: Mask
  /**
   * The states its cases are enumerated over: the last layer, or the last
   * slot (FR) plus the last layer. Null when there are too many to list.
   */
  space: 'last-layer' | 'last-slot' | null
  /** How its page groups its cases into case groups, if it does. */
  grouping?: Grouping
}

/**
 * Case groups (see "Case groups" in docs/design-spec.md): `by` names the set
 * whose cases are the groups, and `then` a set that divides each of those again.
 */
export interface Grouping {
  by: AlgSetId
  then?: AlgSetId
}

// Slot numbers follow cubing.js's 3×3×3: edges UF UR UB UL DF DR DB DL FR FL BR BL,
// corners UFR URB UBL ULF DRF DFL DLB DBR.
const U_EDGES = [0, 1, 2, 3]
const CROSS_EDGES = [4, 5, 6, 7]
// Edges in Roux’s left and right 1×2×3 blocks: DR DL FR FL BR BL.
const BLOCK_EDGES = [5, 7, 8, 9, 10, 11]
const E_EDGES = [8, 9, 10, 11]
// The front-right slot, where last-slot sets insert their pair.
const FR_EDGE = 8
const FR_CORNER = 4
const U_CORNERS = [0, 1, 2, 3]
const D_CORNERS = [4, 5, 6, 7]

const preserved = (o: OrbitState, slot: number): boolean => o.pieces[slot] === slot && o.orientation[slot] === 0
const allPreserved = (o: OrbitState, slots: number[]): boolean => slots.every((s) => preserved(o, s))
const anyDisturbed = (o: OrbitState, slots: number[]): boolean => slots.some((s) => !preserved(o, s))

const outsideUPreserved = (n: CubeState): boolean =>
  allPreserved(n.EDGES, [...CROSS_EDGES, ...E_EDGES]) && allPreserved(n.CORNERS, D_CORNERS)
const orientationChanged = (o: OrbitState, slots: number[]): boolean => slots.some((s) => o.orientation[s] !== 0)
const permutationChanged = (o: OrbitState, slots: number[]): boolean => slots.some((s) => o.pieces[s] !== s)
const eoChanged = (n: CubeState): boolean => orientationChanged(n.EDGES, U_EDGES)
const coChanged = (n: CubeState): boolean => orientationChanged(n.CORNERS, U_CORNERS)
const epChanged = (n: CubeState): boolean => permutationChanged(n.EDGES, U_EDGES)
const cpChanged = (n: CubeState): boolean => permutationChanged(n.CORNERS, U_CORNERS)
const uOrientationChanged = (n: CubeState): boolean => eoChanged(n) || coChanged(n)
const uPermutationChanged = (n: CubeState): boolean => epChanged(n) || cpChanged(n)

export const isUPiece = (orbit: 'EDGES' | 'CORNERS', piece: number): boolean =>
  (orbit === 'EDGES' ? U_EDGES : U_CORNERS).includes(piece)

export const ALG_SETS: readonly AlgSetDefinition[] = [
  {
    id: 'F2L',
    name: 'F2L',
    matches: (n) =>
      allPreserved(n.EDGES, CROSS_EDGES) &&
      (anyDisturbed(n.EDGES, E_EDGES) || anyDisturbed(n.CORNERS, D_CORNERS)),
    view: 'full',
    space: null,
    mask: (orbit, piece) => (isUPiece(orbit, piece) ? 'dim' : 'regular')
  },
  {
    // Insert the FR pair while orienting the U-layer edges. Preserves the cross
    // and the other three slots; the U layer is unrestricted. Every last-slot
    // F2L alg for FR is a ZBLS, of the case whose edges it happens to orient.
    id: 'ZBLS',
    name: 'ZBLS',
    matches: (n) =>
      allPreserved(n.EDGES, [...CROSS_EDGES, ...E_EDGES.filter((e) => e !== FR_EDGE)]) &&
      allPreserved(n.CORNERS, D_CORNERS.filter((c) => c !== FR_CORNER)) &&
      (!preserved(n.EDGES, FR_EDGE) || !preserved(n.CORNERS, FR_CORNER)),
    view: 'full',
    space: 'last-slot',
    // U corners don't matter, and U edges only for their orientation.
    mask: (orbit, piece) => (!isUPiece(orbit, piece) ? 'regular' : orbit === 'EDGES' ? 'top-only' : 'dim')
  },
  {
    id: 'OLL',
    name: 'OLL',
    grouping: { by: 'EOLL' },
    matches: (n) => outsideUPreserved(n) && uOrientationChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: () => 'top-only'
  },
  {
    // First look of 2-look OLL; corners are ignored.
    id: 'EOLL',
    name: 'EOLL',
    matches: (n) => outsideUPreserved(n) && eoChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: (orbit) => (orbit === 'EDGES' ? 'top-only' : 'dim')
  },
  {
    // Second look of 2-look OLL; permutation is ignored.
    id: 'OCLL',
    name: 'OCLL',
    matches: (n) => outsideUPreserved(n) && !eoChanged(n) && coChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: () => 'top-only'
  },
  {
    id: 'PLL',
    name: 'PLL',
    grouping: { by: 'CPLL' },
    matches: (n) => outsideUPreserved(n) && !uOrientationChanged(n) && uPermutationChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: () => 'regular'
  },
  {
    // First look of 2-look PLL; edge permutation is ignored.
    id: 'CPLL',
    name: 'CPLL',
    matches: (n) => outsideUPreserved(n) && !uOrientationChanged(n) && cpChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: (orbit) => (orbit === 'EDGES' ? 'top-only' : 'regular')
  },
  {
    // Second look of 2-look PLL.
    id: 'EPLL',
    name: 'EPLL',
    matches: (n) => outsideUPreserved(n) && !uOrientationChanged(n) && !cpChanged(n) && epChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: () => 'regular'
  },
  {
    // Corner orientation is ignored; every PLL is a ZBLL.
    id: 'ZBLL',
    name: 'ZBLL',
    grouping: { by: 'OCLL', then: 'COLL' },
    matches: (n) => outsideUPreserved(n) && !eoChanged(n) && uPermutationChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: () => 'regular'
  },
  {
    // Edge permutation is ignored; corners may orient, permute, or both.
    id: 'COLL',
    name: 'COLL',
    grouping: { by: 'OCLL' },
    matches: (n) => outsideUPreserved(n) && !eoChanged(n) && (coChanged(n) || cpChanged(n)),
    view: 'last-layer',
    space: 'last-layer',
    mask: (orbit) => (orbit === 'EDGES' ? 'top-only' : 'regular')
  },
  {
    // Preserve both Roux blocks; the six remaining edges are unrestricted.
    id: 'CMLL',
    name: 'CMLL',
    grouping: { by: 'OCLL' },
    matches: (n) =>
      allPreserved(n.EDGES, BLOCK_EDGES) &&
      allPreserved(n.CORNERS, D_CORNERS) &&
      (coChanged(n) || cpChanged(n)),
    view: 'last-layer',
    space: 'last-layer',
    mask: (orbit) => (orbit === 'EDGES' ? 'dim' : 'regular')
  }
]

/** Algs shorter than this (STM, after simplifying cancels) belong to no set. */
export const MIN_SET_MEMBER_STM = 3
