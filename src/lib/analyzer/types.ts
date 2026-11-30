export type Face = "U" | "D" | "F" | "B" | "R" | "L";

/** One orbit of a KPuzzle transformation or pattern, as cubing.js stores it. */
export interface OrbitState {
  /** pieces[slot] (or permutation[slot]) is the piece that sits in that slot. */
  pieces: number[];
  /** Orientation of the piece in each slot, relative to that slot. */
  orientation: number[];
}

export type CubeState = Record<"EDGES" | "CORNERS" | "CENTERS", OrbitState>;
