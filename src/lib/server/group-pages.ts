// Group pages and their URLs (see "Group pages" in docs/design-spec.md). A case
// group that divides into more groups has its own page, at its set's page plus
// a segment for each group down to it: /puzzle/3x3x3/set/ZBLL/T. A segment is any address of
// the grouping case in its own set, or "skip" for the skip group; the cases of
// a group are below it (see ./case-addresses).
import { caseGroupIds, listedCases } from './case-ids'
import type { AlgSetDefinition, AlgSetId } from '../analyzer/sets'
import { caseKey, decodeSegment } from '../case-urls'
import { setPath } from '../alg-url'
import { at } from '../at'
import { groupLabel, groupNaming, groupingSets, type GroupNaming } from './case-groups'
import { pagedLevels, resolveGroups } from './case-addresses'
import { setLabels } from './set-pages'
import { setsPuzzlePath } from './puzzles'
import type postgres from 'postgres'

/** A group page on the way to a page, as breadcrumbs show it. */
export interface GroupCrumb {
  name: string
  /** Its canonical URL. */
  path: string
}

export interface FoundGroup {
  /** The grouping cases naming the group and each group above it, outermost first; null for a skip group. */
  caseIds: Array<string | null>
  /** The groups down to and including this one. */
  crumbs: GroupCrumb[]
  /** Set when the URL should redirect to the group's canonical one. */
  redirect: 301 | 302 | undefined
}

/** The crumbs for a chain of groups, given by their grouping cases, outermost first. */
export function groupCrumbs (
  puzzlePrefix: string,
  set: AlgSetDefinition,
  setName: string,
  caseIds: ReadonlyArray<string | null>,
  naming: ReadonlyMap<AlgSetId, GroupNaming>
): GroupCrumb[] {
  const sets = groupingSets(set)
  let path = setPath(puzzlePrefix, setName)
  return caseIds.map((caseId, depth) => {
    const { name, segment } = groupLabel(naming, at(sets, depth), caseId)
    path = `${path}/${segment}`
    return { name, path }
  })
}

/** The group pages above a case, outermost first. */
export async function caseGroupCrumbs (sql: postgres.Sql, set: AlgSetDefinition, caseId: string): Promise<GroupCrumb[]> {
  const caseIds = pagedLevels(set).map((groupSet) => {
    const group = caseGroupIds(set.id, groupSet).get(caseId)
    if (group === undefined) throw new Error(`${set.id} case ${caseId} has no ${groupSet} group.`)
    return group
  })
  return caseIds.length > 0 ? groupCrumbs(await setsPuzzlePath(sql), set, (await setLabels(sql)).get(set.id) ?? set.name, caseIds, await groupNaming(sql, set)) : []
}

/**
 * The group page that the raw path segments after `/puzzle/<puzzle>/set/<set>/` lead to, if
 * any. Each segment leads to a grouping case the way a path to that case would
 * in its own set (see `resolveGroups`), or is "skip". A single segment that is
 * the id of one of the set's own cases is that case's, not a group's. The page
 * is served in place when each segment is its group's canonical segment, its
 * id or an alias; another spelling of a canonical one redirects (301), and a
 * former address with a 302 whatever else is in the path.
 */
export async function findGroup (sql: postgres.Sql, set: AlgSetDefinition, segments: readonly string[]): Promise<FoundGroup | undefined> {
  const levels = pagedLevels(set)
  if (segments.length === 0 || segments.length > levels.length) return undefined
  const cases = listedCases(set.id)?.map((c) => c.id) ?? []
  if (segments.length === 1 && cases.some((id) => caseKey(id) === caseKey(decodeSegment(at(segments, 0)) ?? ''))) return undefined
  const steps = await resolveGroups(sql, set, segments)
  if (steps === undefined) return undefined
  const caseIds = steps.map((s) => s.caseId)
  let members = cases
  for (const [depth, caseId] of caseIds.entries()) {
    const groupOf = caseGroupIds(set.id, at(levels, depth))
    members = members.filter((id) => groupOf.get(id) === caseId)
    // A grouping case that none of the cases here make is no group.
    if (members.length === 0) return undefined
  }
  const redirect = steps.some((s) => s.how === 'former') ? 302 : steps.some((s) => s.how === 'respelled') ? 301 : undefined
  return { caseIds, crumbs: groupCrumbs(await setsPuzzlePath(sql), set, (await setLabels(sql)).get(set.id) ?? set.name, caseIds, await groupNaming(sql, set)), redirect }
}
