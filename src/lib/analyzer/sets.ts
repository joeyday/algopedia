// Layer 1: alg-set predicates on an alg's net effect (see "Layer 1" in
// docs/design-spec.md). A predicate says only what the alg preserves and what
// it orients or permutes, never which case it solves.
import type { CubeState, OrbitState } from "./types";

export type AlgSetId = "F2L" | "OLL" | "PLL";

/** How a diagram treats a piece, chosen by the piece's identity (home slot). */
export type PieceMask = "regular" | "dim" | "top-only";
export type Mask = (orbit: "EDGES" | "CORNERS", piece: number) => PieceMask;

export interface AlgSetDefinition {
  id: AlgSetId;
  name: string;
  /** True when the net effect (centers already home) belongs to this set. */
  matches: (net: CubeState) => boolean;
  view: "full" | "last-layer";
  mask: Mask;
}

// Slot numbers follow cubing.js's 3×3×3: edges UF UR UB UL DF DR DB DL FR FL BR BL,
// corners UFR URB UBL ULF DRF DFL DLB DBR.
const U_EDGES = [0, 1, 2, 3];
const CROSS_EDGES = [4, 5, 6, 7];
const E_EDGES = [8, 9, 10, 11];
const U_CORNERS = [0, 1, 2, 3];
const D_CORNERS = [4, 5, 6, 7];

const preserved = (o: OrbitState, slot: number) => o.pieces[slot] === slot && o.orientation[slot] === 0;
const allPreserved = (o: OrbitState, slots: number[]) => slots.every((s) => preserved(o, s));
const anyDisturbed = (o: OrbitState, slots: number[]) => slots.some((s) => !preserved(o, s));

const outsideUPreserved = (n: CubeState) =>
  allPreserved(n.EDGES, [...CROSS_EDGES, ...E_EDGES]) && allPreserved(n.CORNERS, D_CORNERS);
const uOrientationChanged = (n: CubeState) =>
  U_EDGES.some((s) => n.EDGES.orientation[s] !== 0) || U_CORNERS.some((s) => n.CORNERS.orientation[s] !== 0);
const uPermutationChanged = (n: CubeState) =>
  U_EDGES.some((s) => n.EDGES.pieces[s] !== s) || U_CORNERS.some((s) => n.CORNERS.pieces[s] !== s);

const isUPiece = (orbit: "EDGES" | "CORNERS", piece: number) =>
  (orbit === "EDGES" ? U_EDGES : U_CORNERS).includes(piece);

export const ALG_SETS: readonly AlgSetDefinition[] = [
  {
    id: "F2L",
    name: "F2L",
    matches: (n) =>
      allPreserved(n.EDGES, CROSS_EDGES) &&
      (anyDisturbed(n.EDGES, E_EDGES) || anyDisturbed(n.CORNERS, D_CORNERS)),
    view: "full",
    mask: (orbit, piece) => (isUPiece(orbit, piece) ? "dim" : "regular"),
  },
  {
    id: "OLL",
    name: "OLL",
    matches: (n) => outsideUPreserved(n) && uOrientationChanged(n),
    view: "last-layer",
    mask: () => "top-only",
  },
  {
    id: "PLL",
    name: "PLL",
    matches: (n) => outsideUPreserved(n) && !uOrientationChanged(n) && uPermutationChanged(n),
    view: "last-layer",
    mask: () => "regular",
  },
];

/** Algs shorter than this (STM, after simplifying cancels) belong to no set. */
export const MIN_SET_MEMBER_STM = 3;
