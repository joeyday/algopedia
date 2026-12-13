// Layer 1: alg-set predicates on an alg's net effect (see "Layer 1" in
// docs/design-spec.md). A predicate says only what the alg preserves and what
// it orients or permutes, never which case it solves.
import type { CubeState, OrbitState } from './types'

/**
 * The built-in sets' page ids, assigned once at random and never changed (see
 * "Page ids" in docs/design-spec.md). The keys are what each set was called
 * when it was its own id, which is why the migration that moved stored data to
 * these ids reads them, and why tests and code that must name one write
 * `SET_ID.PLL`. A set's name is a name like any other and may change; its id
 * may not. Until sets are user-defined (#7) a new set is added by writing a
 * random id here (`randomPageId`, or `npm run` any node REPL) and a migration
 * that registers its id and its cases' ids.
 */
export const SET_ID = {
  F2L: 'r1nqe66q',
  ZBLS: '3rgzn09c',
  OLL: 'w2thnrc2',
  EOLL: '5cb0rj0f',
  OCLL: 'j2uwg4s8',
  PLL: 'ae2csdvv',
  CPLL: 'j8672c8v',
  EPLL: '6n2biqey',
  ZBLL: '44d6q5c0',
  COLL: 'kw6bzai9',
  CMLL: 'b0e4zf12'
} as const

/**
 * The page id of the puzzle the built-in sets belong to, the 3×3×3, which migration
 * 012 creates (see "Puzzles" in docs/design-spec.md). Every set is on it until
 * sets are user-defined (#7), so any other puzzle has methods but no sets for now.
 * Like any puzzle it may be renamed; its id may not change.
 */
export const SET_PUZZLE_ID = 'r7qfeobx'

export type AlgSetName = keyof typeof SET_ID
export type AlgSetId = (typeof SET_ID)[AlgSetName]

/** How a diagram treats a piece, chosen by the piece's identity (home slot). */
export type PieceMask = 'regular' | 'dim' | 'top-only'
export type Mask = (orbit: 'EDGES' | 'CORNERS', piece: number) => PieceMask

export interface AlgSetDefinition {
  id: AlgSetId
  /** What the set is called until a community name is given to it. It stays an address of the set either way. */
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
  /**
   * The sets whose cases are its case groups, outermost first: each after the
   * first divides the groups before it again (see "Case groups" in
   * docs/design-spec.md). Absent when it isn't grouped.
   */
  grouping?: readonly AlgSetId[]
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
    id: SET_ID.F2L,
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
    id: SET_ID.ZBLS,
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
    id: SET_ID.OLL,
    name: 'OLL',
    grouping: [SET_ID.EOLL],
    matches: (n) => outsideUPreserved(n) && uOrientationChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: () => 'top-only'
  },
  {
    // First look of 2-look OLL; corners are ignored.
    id: SET_ID.EOLL,
    name: 'EOLL',
    matches: (n) => outsideUPreserved(n) && eoChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: (orbit) => (orbit === 'EDGES' ? 'top-only' : 'dim')
  },
  {
    // Second look of 2-look OLL; permutation is ignored.
    id: SET_ID.OCLL,
    name: 'OCLL',
    matches: (n) => outsideUPreserved(n) && !eoChanged(n) && coChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: () => 'top-only'
  },
  {
    id: SET_ID.PLL,
    name: 'PLL',
    grouping: [SET_ID.CPLL],
    matches: (n) => outsideUPreserved(n) && !uOrientationChanged(n) && uPermutationChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: () => 'regular'
  },
  {
    // First look of 2-look PLL; edge permutation is ignored.
    id: SET_ID.CPLL,
    name: 'CPLL',
    matches: (n) => outsideUPreserved(n) && !uOrientationChanged(n) && cpChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: (orbit) => (orbit === 'EDGES' ? 'top-only' : 'regular')
  },
  {
    // Second look of 2-look PLL.
    id: SET_ID.EPLL,
    name: 'EPLL',
    matches: (n) => outsideUPreserved(n) && !uOrientationChanged(n) && !cpChanged(n) && epChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: () => 'regular'
  },
  {
    // Corner orientation is ignored; every PLL is a ZBLL.
    id: SET_ID.ZBLL,
    name: 'ZBLL',
    grouping: [SET_ID.OCLL, SET_ID.COLL],
    matches: (n) => outsideUPreserved(n) && !eoChanged(n) && uPermutationChanged(n),
    view: 'last-layer',
    space: 'last-layer',
    mask: () => 'regular'
  },
  {
    // Edge permutation is ignored; corners may orient, permute, or both.
    id: SET_ID.COLL,
    name: 'COLL',
    grouping: [SET_ID.OCLL],
    matches: (n) => outsideUPreserved(n) && !eoChanged(n) && (coChanged(n) || cpChanged(n)),
    view: 'last-layer',
    space: 'last-layer',
    mask: (orbit) => (orbit === 'EDGES' ? 'top-only' : 'regular')
  },
  {
    // Preserve both Roux blocks; the six remaining edges are unrestricted.
    id: SET_ID.CMLL,
    name: 'CMLL',
    grouping: [SET_ID.OCLL],
    matches: (n) =>
      allPreserved(n.EDGES, BLOCK_EDGES) &&
      allPreserved(n.CORNERS, D_CORNERS) &&
      (coChanged(n) || cpChanged(n)),
    view: 'last-layer',
    space: 'last-layer',
    mask: (orbit) => (orbit === 'EDGES' ? 'dim' : 'regular')
  }
]

/** The sets that belong to a puzzle, by its page id: every set is on the 3×3×3 until sets are user-defined (#7), so any other puzzle has none. */
export const setsOfPuzzle = (puzzlePageId: string): readonly AlgSetDefinition[] => puzzlePageId === SET_PUZZLE_ID ? ALG_SETS : []

/** Algs shorter than this (STM, after simplifying cancels) belong to no set. */
export const MIN_SET_MEMBER_STM = 3
