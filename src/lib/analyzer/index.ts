// The analyzer: layers 0 and 1 of docs/design-spec.md. Deterministic, so the
// browser and the server can both run it and get the same answer.
import { caseStateOf, centersHome, loadKPuzzle, stateOfTransformation, stmAfterSimplify, transformationOf } from './cube'
import { aufVariants, memberCase } from './cases'
import { renderDiagram } from './diagram'
import { AlgSyntaxError, type ParsedMove, PRIME, formatMoves, parseAlg } from './notation'
import { withClosingRotation } from './orientation'
import { ALG_SETS, type AlgSetId, MIN_SET_MEMBER_STM } from './sets'
import type { CubeState } from './types'
import { parseErrors } from '../../copy'

export { AlgSyntaxError, PRIME }
export type { AlgSetId, CubeState }

/** Bump whenever a change could alter any alg's analysis; cached results are recomputed. (Not for #37: stored analyses have the same shape and content, and migration 010 moved their set ids itself.) */
export const ANALYZER_VERSION = 8

export interface SetMembership {
  id: AlgSetId
  name: string
  /** SVG of this alg's exact case state, masked for the set. */
  diagram: string
  /** The set's case this alg solves (layer 2), by its key. The site gives the case an id when it first exists; the analyzer, which runs in the browser too, can't know it. */
  caseKey: string
}

/** What an alg's stored analysis says of a set: as `SetMembership`, with the stored page id of the case in place of its key. */
export interface StoredMembership {
  id: AlgSetId
  name: string
  diagram: string
  caseId: string
}

export interface Analysis {
  analyzerVersion: number
  /** Canonical form, as stored and shown: body moves plus `[closing]` if needed. */
  canonical: string
  /** The body, without the closing rotation. */
  moves: string
  /** The closing rotation, e.g. "y′", or "" when none is needed. */
  closingRotation: string
  /** Slice turn metric after simplifying cancels; rotations don't count. */
  stm: number
  /** The alg's net effect, with centers home. */
  netEffect: CubeState
  /** The cube state this alg solves: its inverse applied to a solved cube. */
  caseState: CubeState
  sets: SetMembership[]
}

/** An analysis as stored for an alg: its cases are known by their ids. */
export type StoredAnalysis = Omit<Analysis, 'sets'> & { sets: StoredMembership[] }

export type AnalyzeResult = { ok: true, analysis: Analysis } | { ok: false, error: string }

export async function analyze (input: string): Promise<AnalyzeResult> {
  const kpuzzle = await loadKPuzzle()
  let parsed: { moves: ParsedMove[] }
  try {
    parsed = parseAlg(input)
  } catch (e) {
    if (e instanceof AlgSyntaxError) return { ok: false, error: e.message }
    throw e
  }
  const { body, closing } = withClosingRotation(kpuzzle, parsed.moves)
  if (body.length === 0) return { ok: false, error: parseErrors.onlyRotations }

  const full = [...body, ...closing]
  const net = transformationOf(kpuzzle, full)
  if (!centersHome(net)) throw new Error('Closing rotation left the centers turned; this is a bug.')
  const netEffect = stateOfTransformation(net)
  const caseState = caseStateOf(kpuzzle, full)
  const stm = stmAfterSimplify(body)

  const moves = formatMoves(body)
  const closingRotation = formatMoves(closing)
  const canonical = closingRotation !== '' ? `${moves} [${closingRotation}]` : moves

  const variants = aufVariants(caseState)
  const sets: SetMembership[] =
    stm < MIN_SET_MEMBER_STM
      ? []
      : ALG_SETS.flatMap((s) => {
        const kase = memberCase(s, variants)
        if (kase == null) return []
        return [{
          id: s.id,
          name: s.name,
          diagram: renderDiagram(caseState, s.mask, s.view, `${s.name} case state of ${canonical}`),
          caseKey: kase.key
        }]
      })

  return {
    ok: true,
    analysis: { analyzerVersion: ANALYZER_VERSION, canonical, moves, closingRotation, stm, netEffect, caseState, sets }
  }
}
