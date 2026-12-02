// The cases shown on set and case pages: every case of a set the analyzer can
// enumerate, or, for F2L, the cases that algs on the site solve.
import { ALG_SETS, type AlgSetDefinition } from '../analyzer/sets'
import { aufVariants, caseKeyFromVariants, enumerateCases } from '../analyzer/cases'
import { renderDiagram } from '../analyzer/diagram'
import type { CubeState } from '../analyzer/types'
import { fraction } from '../ui/format'
import { at } from '../at'
import { algsInSet, type SetMember } from './sets'
import type postgres from 'postgres'

export interface CaseCard {
  id: string
  /** Canonical diagram: the AUF of the case whose masked view sorts first. */
  diagram: string
  /** e.g. "1/72", or null when the set's cases aren't enumerated. */
  probability: string | null
  algs: SetMember[]
}

export const findSet = (id: string): AlgSetDefinition | undefined => ALG_SETS.find((s) => s.id === id)

function card (set: AlgSetDefinition, id: string, representative: CubeState, probability: string | null, algs: SetMember[]): CaseCard {
  return { id, diagram: renderDiagram(representative, set.mask, set.view, `${set.name} case ${id}`), probability, algs }
}

/** Every case of the set, most likely first; for F2L only cases with algs. Algs grouped under their case. */
export function caseCards (set: AlgSetDefinition, members: SetMember[]): { cards: CaseCard[], skip: string | null } {
  const byCase = new Map<string, SetMember[]>()
  for (const m of members) {
    byCase.set(m.membership.caseId, [...(byCase.get(m.membership.caseId) ?? []), m])
  }
  const all = enumerateCases(set.id)
  if (all != null) {
    return {
      cards: all.cases.map((c) => card(set, c.id, c.representative, fraction(c.states, all.total), byCase.get(c.id) ?? [])),
      skip: fraction(Math.round(all.skipProbability * all.total), all.total)
    }
  }
  const cards = [...byCase].map(([id, algs]) =>
    card(set, id, caseKeyFromVariants(aufVariants(at(algs, 0).caseState), set.mask).representative, null, algs))
  return { cards, skip: null }
}

/**
 * The diagram of one case, as a case page shows it: for most sets the case's
 * canonical view, and for F2L (whose cases aren't listed) the view of its first
 * alg. Null when the case isn't known.
 */
export async function caseDiagram (sql: postgres.Sql, set: AlgSetDefinition, caseId: string, label: string): Promise<string | null> {
  const all = enumerateCases(set.id)
  if (all != null) {
    const found = all.cases.find((c) => c.id === caseId)
    return found != null ? renderDiagram(found.representative, set.mask, set.view, label) : null
  }
  const [first] = await algsInSet(sql, set.id, caseId)
  return first != null ? card(set, caseId, caseKeyFromVariants(aufVariants(first.caseState), set.mask).representative, null, []).diagram : null
}
