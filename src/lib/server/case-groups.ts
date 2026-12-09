// A set's case groups: its cases sorted into the groups its grouping defines
// (see "Case groups" in docs/design-spec.md), named and ordered.
import { caseGroupIds, enumerateCases } from '../analyzer/cases'
import type { AlgSetDefinition, AlgSetId } from '../analyzer/sets'
import { cleanName, sortByName } from '../case-names'
import { caseKey } from '../case-urls'
import { nameSlug } from '../method-names'
import { setLabel } from '../set-names'
import { caseRecords, setCaseUrlNames } from './case-pages'
import { setNames } from './set-pages'
import type postgres from 'postgres'
import { at } from '../at'
import { casePage, setPage } from '../../copy'

/** What a grouping set and its cases are called now. */
export interface GroupNaming {
  setName: string
  /** The canonical names of its named cases, by case id. */
  caseNames: ReadonlyMap<string, string | null>
  /** What their canonical URLs spell, by case id. */
  urlNames: ReadonlyMap<string, string>
}

export interface CaseGroup<T> {
  /** The grouping set's case, or null for its skip. */
  caseId: string | null
  name: string
  /** Its part of a group page's canonical URL, encoded. */
  segment: string
  /** Every case in the group, in the order given. */
  cases: T[]
  /** The groups it divides into, when the grouping has another level. A group with any has its own page. */
  groups: Array<CaseGroup<T>>
}

/** The last URL segment of every skip group's page. */
export const SKIP_SEGMENT = 'skip'

/** The sets whose cases are a set's groups, outermost first; empty when it isn't grouped. */
export function groupingSets (set: AlgSetDefinition): readonly AlgSetId[] {
  return set.grouping ?? []
}

/** The current names of a set's grouping sets and their cases, for `groupCases`. */
export async function groupNaming (sql: postgres.Sql, set: AlgSetDefinition): Promise<Map<AlgSetId, GroupNaming>> {
  const sets = groupingSets(set)
  const naming = new Map<AlgSetId, GroupNaming>()
  if (sets.length === 0) return naming
  const names = await setNames(sql)
  for (const id of sets) {
    const records = await caseRecords(sql, id)
    naming.set(id, {
      setName: setLabel(id, names.get(id)),
      caseNames: new Map([...records].map(([caseId, r]) => [caseId, r.name])),
      urlNames: await setCaseUrlNames(sql, id, records)
    })
  }
  return naming
}

/** The names of one of the grouping sets, which `naming` must cover. */
function namesOf (naming: ReadonlyMap<AlgSetId, GroupNaming>, groupSet: AlgSetId): GroupNaming {
  const names = naming.get(groupSet)
  if (names === undefined) throw new Error(`No names for the ${groupSet} groups.`)
  return names
}

/**
 * What a group is called and what its URL spells: the grouping set's case's
 * canonical name and URL name (or its id), or for the skip group (null) the
 * set's name and "skip". A case whose URL name is "skip" goes by its id, so as
 * not to be taken for the skip group.
 */
export function groupLabel (
  naming: ReadonlyMap<AlgSetId, GroupNaming>,
  groupSet: AlgSetId,
  caseId: string | null
): Pick<CaseGroup<never>, 'name' | 'segment'> {
  const names = namesOf(naming, groupSet)
  if (caseId === null) return { name: setPage.skipGroup(names.setName), segment: SKIP_SEGMENT }
  const name = cleanName(names.caseNames.get(caseId) ?? '')
  const urlName = names.urlNames.get(caseId)
  return {
    name: name !== '' ? name : casePage.title(names.setName, caseId),
    segment: urlName !== undefined && caseKey(urlName) !== SKIP_SEGMENT ? nameSlug(urlName) : caseId
  }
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
    const names = namesOf(naming, groupSet)
    const groupOf = caseGroupIds(set.id, groupSet)
    const byGroup = new Map<string | null, T[]>()
    for (const c of members) {
      const id = groupOf.get(c.id)
      if (id === undefined) throw new Error(`${set.id} case ${c.id} has no ${groupSet} group.`)
      const list = byGroup.get(id)
      if (list === undefined) byGroup.set(id, [c])
      else list.push(c)
    }
    const group = (caseId: string | null): CaseGroup<T>[] => {
      const list = byGroup.get(caseId)
      return list === undefined ? [] : [{ caseId, ...groupLabel(naming, groupSet, caseId), cases: list, groups: level(list, depth + 1) }]
    }
    const canonical = (caseId: string): string => cleanName(names.caseNames.get(caseId) ?? '')
    const ids = enumerateCases(groupSet)?.cases.map((c) => c.id) ?? []
    return [...sortByName(ids, canonical).flatMap(group), ...group(null)]
  }

  return level(cases, 0)
}

/** The group that a chain of grouping cases (outermost first) leads to in a tree of groups, or undefined if the chain leaves it. */
export function groupAt<T> (groups: ReadonlyArray<CaseGroup<T>>, caseIds: ReadonlyArray<string | null>): CaseGroup<T> | undefined {
  let found: CaseGroup<T> | undefined
  let level = groups
  for (const caseId of caseIds) {
    found = level.find((g) => g.caseId === caseId)
    if (found === undefined) return undefined
    level = found.groups
  }
  return found
}
