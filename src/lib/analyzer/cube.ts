// Thin adapter over cubing.js's KPuzzle for the 3×3×3.
import type { KPuzzle, KTransformation } from 'cubing/kpuzzle'
import { cube3x3x3 } from 'cubing/puzzles'
import { Alg } from 'cubing/alg'
import type { CubeState } from './types'
import { type ParsedMove, toCubingString } from './notation'

let kpuzzlePromise: Promise<KPuzzle> | undefined

export async function loadKPuzzle (): Promise<KPuzzle> {
  return (await (kpuzzlePromise ??= cube3x3x3.kpuzzle()))
}

export function transformationOf (kpuzzle: KPuzzle, moves: readonly ParsedMove[]): KTransformation {
  return kpuzzle.algToTransformation(toCubingString(moves))
}

/** A transformation's data as our plain CubeState (what's in each slot). */
export function stateOfTransformation (t: KTransformation): CubeState {
  const d = t.transformationData
  const orbit = (name: 'EDGES' | 'CORNERS' | 'CENTERS') => ({
    pieces: [...d[name]!.permutation],
    orientation: [...d[name]!.orientationDelta]
  })
  return { EDGES: orbit('EDGES'), CORNERS: orbit('CORNERS'), CENTERS: orbit('CENTERS') }
}

/** The case state: the inverse of the moves applied to a solved cube. */
export function caseStateOf (kpuzzle: KPuzzle, moves: readonly ParsedMove[]): CubeState {
  return stateOfTransformation(transformationOf(kpuzzle, moves).invert())
}

/** True when the transformation leaves every center where it started. */
export function centersHome (t: KTransformation): boolean {
  return t.transformationData.CENTERS!.permutation.every((p, i) => p === i)
}

/**
 * Length in the slice turn metric after cancelling moves are simplified away.
 * Face, wide and slice moves count 1 each; rotations count 0.
 */
export function stmAfterSimplify (moves: readonly ParsedMove[]): number {
  const simplified = new Alg(toCubingString(moves)).experimentalSimplify({
    cancel: true,
    puzzleSpecificSimplifyOptions: cube3x3x3.puzzleSpecificSimplifyOptions
  })
  let n = 0
  for (const leaf of simplified.experimentalLeafMoves()) {
    if (!/^[xyz]$/.test(leaf.family)) n++
  }
  return n
}
