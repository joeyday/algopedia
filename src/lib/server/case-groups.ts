// A set page's case groups: its cases sorted into the groups its grouping
// defines (see "Case groups" in docs/design-spec.md), named and ordered.
import { caseGroupIds, enumerateCases } from '../analyzer/cases'
import type { AlgSetDefinition, AlgSetId } from '../analyzer/sets'
import { cleanName, sortByName } from '../case-names'
import { setLabel } from '../set-names'
import { caseRecords } from './case-pages'
import { setNames } from './set-pages'
import type postgres from 'postgres'
import { at } from '../at'
import { casePage, setPage } from '../../copy'

/** What a grouping set and its cases are called now. */
export interface GroupNaming {
  setName: string
  /** The canonical names of its named cases, by case id. */
  caseNames: ReadonlyMap<string, string | null>
}

export interface CaseGroup<T> {
  /** The grouping set's case, or null for its skip. */
  caseId: string | null
  name: string
  /** Every case in the group, in the order given. */
  cases: T[]
  /** The groups it divides into, when the grouping has another level. */
  groups: Array<CaseGroup<T>>
}

/** The sets whose cases are a set's groups, outermost first; empty when it isn't grouped. */
export function groupingSets (set: AlgSetDefinition): AlgSetId[] {
  if (set.grouping === undefined) return []
  const { by, then } = set.grouping
  return then === undefined ? [by] : [by, then]
}

/** The current names of a set's grouping sets and their cases, for `groupCases`. */
export async function groupNaming (sql: postgres.Sql, set: AlgSetDefinition): Promise<Map<AlgSetId, GroupNaming>> {
  const sets = groupingSets(set)
  const naming = new Map<AlgSetId, GroupNaming>()
  if (sets.length === 0) return naming
  const names = await setNames(sql)
  for (const id of sets) {
    const records = await caseRecords(sql, id)
    naming.set(id, { setName: setLabel(id, names.get(id)), caseNames: new Map([...records].map(([caseId, r]) => [caseId, r.name])) })
  }
  return naming
}

/**
 * A set's cases in its case groups: named groups alphabetically, then unnamed
 * ones (in the grouping set's order, most likely first), then the skip. Groups
 * with no cases are left out, and each group's cases keep the order given, so
 * sort them first. `naming` must cover every grouping set.
 */
export function groupCases<T extends { id: string }> (
  set: AlgSetDefinition,
  cases: readonly T[],
  naming: ReadonlyMap<AlgSetId, GroupNaming>
): Array<CaseGroup<T>> {
  const sets = groupingSets(set)

  const level = (members: readonly T[], depth: number): Array<CaseGroup<T>> => {
    if (depth === sets.length) return []
    const groupSet = at(sets, depth)
    const names = naming.get(groupSet)
    if (names === undefined) throw new Error(`No names for the ${groupSet} groups.`)
    const groupOf = caseGroupIds(set.id, groupSet)
    const byGroup = new Map<string | null, T[]>()
    for (const c of members) {
      const id = groupOf.get(c.id)
      if (id === undefined) throw new Error(`${set.id} case ${c.id} has no ${groupSet} group.`)
      const list = byGroup.get(id)
      if (list === undefined) byGroup.set(id, [c])
      else list.push(c)
    }
    const group = (caseId: string | null, name: string): CaseGroup<T>[] => {
      const list = byGroup.get(caseId)
      return list === undefined ? [] : [{ caseId, name, cases: list, groups: level(list, depth + 1) }]
    }
    const canonical = (caseId: string): string => cleanName(names.caseNames.get(caseId) ?? '')
    const ids = enumerateCases(groupSet)?.cases.map((c) => c.id) ?? []
    return [
      ...sortByName(ids, canonical).flatMap((id) => group(id, canonical(id) !== '' ? canonical(id) : casePage.title(names.setName, id))),
      ...group(null, setPage.skipGroup(names.setName))
    ]
  }

  return level(cases, 0)
}
