// The cases shown on set and case pages: every case of a set the analyzer can
// enumerate, or, for F2L, the cases that algs on the site solve.
import { ALG_SETS, type AlgSetDefinition } from '../analyzer/sets'
import { aufVariants, caseKeyFromVariants, enumerateCases, skipState } from '../analyzer/cases'
import { caseIdFor, listedCases } from './case-ids'
import { renderDiagram } from '../analyzer/diagram'
import type { CubeState } from '../analyzer/types'
import { fraction } from '../ui/format'
import { at } from '../at'
import { algsInSet, type SetMember } from './sets'
import { awaitCurrentAnalysis } from './reanalysis'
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
      cards: all.cases.map((c) => card(set, caseIdFor(set.id, c.key), c.representative, fraction(c.states, all.total), byCase.get(caseIdFor(set.id, c.key)) ?? [])),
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
  const all = listedCases(set.id)
  if (all != null) {
    const found = all.find((c) => c.id === caseId)
    return found != null ? renderDiagram(found.representative, set.mask, set.view, label) : null
  }
  const [first] = await algsInSet(sql, set.id, caseId)
  return first != null ? card(set, caseId, caseKeyFromVariants(aufVariants(first.caseState), set.mask).representative, null, []).diagram : null
}

/** A case group's diagram: its grouping set's case, or for the skip group (null) that set solved. */
export function groupDiagram (groupingSet: AlgSetDefinition, caseId: string | null, label: string): string {
  const state = caseId === null ? skipState(groupingSet) : listedCases(groupingSet.id)?.find((c) => c.id === caseId)?.representative
  if (state === undefined) throw new Error(`${groupingSet.id} has no case ${String(caseId)}.`)
  return renderDiagram(state, groupingSet.mask, groupingSet.view, label)
}

/**
 * Which of the given cases have a page: the rule the case page uses. A case of
 * a set whose cases are enumerated exists if the engine lists it, and an F2L
 * case (not listed) only while an alg on the site solves it. Keys are
 * `${setId}/${caseId}`.
 */
export async function existingCases (sql: postgres.Sql, cases: Array<{ setId: string, caseId: string }>): Promise<Set<string>> {
  const found = new Set<string>()
  const unlisted: Array<{ setId: string, caseId: string }> = []
  const listed = new Map<string, Set<string> | null>()
  for (const c of cases) {
    const set = findSet(c.setId)
    if (set === undefined) continue
    if (!listed.has(set.id)) listed.set(set.id, listedCases(set.id)?.reduce((ids, k) => ids.add(k.id), new Set<string>()) ?? null)
    const ids = listed.get(set.id)
    if (ids == null) unlisted.push(c)
    else if (ids.has(c.caseId)) found.add(`${c.setId}/${c.caseId}`)
  }
  if (unlisted.length > 0) {
    await awaitCurrentAnalysis(sql)
    const rows = await sql<Array<{ set_id: string, case_id: string }>>`
      select distinct s->>'id' as set_id, s->>'caseId' as case_id
      from algs, jsonb_array_elements(analysis->'sets') s
      where (s->>'id', s->>'caseId') in (select * from unnest(${unlisted.map((c) => c.setId)}::text[], ${unlisted.map((c) => c.caseId)}::text[]))`
    for (const r of rows) found.add(`${r.set_id}/${r.case_id}`)
  }
  return found
}

/** The ids of every case the engine knows for a set, including those with no record yet. For F2L, only cases with algs. */
export async function knownCaseIds (sql: postgres.Sql | postgres.TransactionSql, set: AlgSetDefinition): Promise<string[]> {
  const all = listedCases(set.id)
  if (all != null) return all.map((c) => c.id)
  return caseCards(set, await algsInSet(sql, set.id)).cards.map((c) => c.id)
}
