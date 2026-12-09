// Group pages and their URLs (see "Group pages" in docs/design-spec.md). A case
// group that divides into more groups has its own page, at its set's page plus
// a segment for each group down to it: /set/ZBLL/T. A segment is anything that
// loads the grouping case's own page, or "skip" for the skip group.
import { caseGroupIds, enumerateCases } from '../analyzer/cases'
import type { AlgSetDefinition, AlgSetId } from '../analyzer/sets'
import { EMPTY_CASE_RECORD } from '../case-names'
import { caseKey, caseRoute, decodeSegment } from '../case-urls'
import { methodNameFromSlug } from '../method-names'
import { setPath } from '../alg-url'
import { at } from '../at'
import { SKIP_SEGMENT, groupLabel, groupNaming, groupingSets, type GroupNaming } from './case-groups'
import { caseRecords, findCase, setCaseUrlNames, setPrefixes } from './case-pages'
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

/** The grouping sets whose groups have pages: all but the last, whose groups are sections. */
const pagedLevels = (set: AlgSetDefinition): readonly AlgSetId[] => groupingSets(set).slice(0, -1)

/** The crumbs for a chain of groups, given by their grouping cases, outermost first. */
export function groupCrumbs (
  set: AlgSetDefinition,
  caseIds: ReadonlyArray<string | null>,
  naming: ReadonlyMap<AlgSetId, GroupNaming>
): GroupCrumb[] {
  const sets = groupingSets(set)
  let path = setPath(set.id)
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
  return caseIds.length > 0 ? groupCrumbs(set, caseIds, await groupNaming(sql, set)) : []
}

/**
 * The grouping case that a raw path segment names (null for the skip), reached
 * exactly as that case's own page is, and the status to redirect with if the
 * segment isn't one that page would load in place.
 */
async function findGroupingCase (
  sql: postgres.Sql,
  groupSet: AlgSetId,
  segment: string
): Promise<{ caseId: string | null, redirect: 301 | 302 | undefined } | undefined> {
  const requested = methodNameFromSlug(segment)
  if (requested === undefined || requested === '') return undefined
  if (caseKey(requested) === SKIP_SEGMENT) return { caseId: null, redirect: decodeSegment(segment) === SKIP_SEGMENT ? undefined : 301 }
  const ids = new Set(enumerateCases(groupSet)?.cases.map((c) => c.id))
  const decoded = decodeSegment(segment) ?? ''
  if (ids.has(decoded)) return { caseId: decoded, redirect: undefined }
  const via = await findCase(sql, groupSet, requested)
  if (via === undefined || !ids.has(via.caseId)) return undefined
  const records = await caseRecords(sql, groupSet)
  const urlName = (await setCaseUrlNames(sql, groupSet, records)).get(via.caseId) ?? ''
  const route = caseRoute(via, segment, records.get(via.caseId) ?? EMPTY_CASE_RECORD, await setPrefixes(sql, groupSet), urlName)
  return { caseId: via.caseId, redirect: route.action === 'redirect' ? route.status : undefined }
}

/**
 * The group page that the raw path segments after `/set/<set>/` lead to, if
 * any. A single segment that is the id of one of the set's own cases is that
 * case's, but otherwise a group's segment is the group's.
 */
export async function findGroup (sql: postgres.Sql, set: AlgSetDefinition, segments: readonly string[]): Promise<FoundGroup | undefined> {
  const levels = pagedLevels(set)
  if (segments.length === 0 || segments.length > levels.length) return undefined
  const cases = enumerateCases(set.id)?.cases.map((c) => c.id) ?? []
  if (segments.length === 1 && cases.includes(decodeSegment(at(segments, 0)) ?? '')) return undefined
  const caseIds: Array<string | null> = []
  const redirects: Array<301 | 302 | undefined> = []
  let members = cases
  for (const [depth, segment] of segments.entries()) {
    const groupSet = at(levels, depth)
    const found = await findGroupingCase(sql, groupSet, segment)
    if (found === undefined) return undefined
    const groupOf = caseGroupIds(set.id, groupSet)
    members = members.filter((id) => groupOf.get(id) === found.caseId)
    // A grouping case that none of the cases here make is no group.
    if (members.length === 0) return undefined
    caseIds.push(found.caseId)
    redirects.push(found.redirect)
  }
  // A former name anywhere in the path makes the whole redirect temporary.
  const redirect = redirects.includes(302) ? 302 : redirects.includes(301) ? 301 : undefined
  return { caseIds, crumbs: groupCrumbs(set, caseIds, await groupNaming(sql, set)), redirect }
}
