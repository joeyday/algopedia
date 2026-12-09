// Case addresses in the database (see "Case addresses" in docs/design-spec.md):
// finding the case a path leads to with one query on `case_addresses`, keeping
// the table in line with names when they change, and rebuilding it from
// history. Every function takes the SQL client, so admin scripts and the
// migration can reuse them outside Astro.
import type postgres from 'postgres'
import { caseGroupIds, enumerateCases } from '../analyzer/cases'
import { ALG_SETS, type AlgSetDefinition, type AlgSetId } from '../analyzer/sets'
import {
  SKIP_GROUP, SKIP_SEGMENT, addressChanges, addressClashes, applyChanges, caseAddresses, groupOnPath,
  type Address, type AddressClash, type AddressedCase, type GroupOnPath, type StoredAddress
} from '../case-addresses'
import { allNames, type CaseRecord } from '../case-names'
import { caseKey, decodeSegment } from '../case-urls'
import { isCanonicalSlug, methodNameFromSlug } from '../method-names'
import { findSet, knownCaseIds } from './cases'

type Sql = postgres.Sql | postgres.TransactionSql
type Names = Pick<CaseRecord, 'name' | 'aliases'>

/** The sets whose cases are a set's groups at the levels that have group pages: all its grouping sets but the last, whose groups are sections. */
export const pagedLevels = (set: AlgSetDefinition): readonly AlgSetId[] => (set.grouping ?? []).slice(0, -1)

/** The sets whose cases' addresses depend on this one: those that have its cases as groups with pages. */
export const dependentSets = (setId: string): AlgSetDefinition[] => ALG_SETS.filter((s) => pagedLevels(s).includes(setId as AlgSetId))

// ---- Looking up ----

/** A row of the table, with the spelling of its case's canonical address. */
export interface AddressRow extends StoredAddress {
  /** Null when the case has no canonical address now: it has no name, so its id is its address. */
  canonicalSpelling: string | null
}

/** The rows of a set's table at these keys, with each one's case's canonical address, in one query. */
export async function findAddresses (sql: Sql, setId: string, keys: readonly string[]): Promise<Map<string, AddressRow>> {
  const rows = await sql<Array<{ key: string, case_id: string, spelling: string, is_current: boolean, is_canonical: boolean, canonical_spelling: string | null }>>`
    select a.key, a.case_id, a.spelling, a.is_current, a.is_canonical, c.spelling as canonical_spelling
    from case_addresses a
    left join case_addresses c on c.set_id = a.set_id and c.case_id = a.case_id and c.is_canonical
    where a.set_id = ${setId} and a.key = any(${keys as string[]}::text[])`
  return new Map(rows.map((r) => [r.key, {
    caseId: r.case_id, key: r.key, spelling: r.spelling, current: r.is_current, canonical: r.is_canonical, canonicalSpelling: r.canonical_spelling
  }]))
}

/**
 * How a group's segment in a path led to its grouping case: the canonical
 * spelling of its address ('canonical'), another spelling of it ('respelled'),
 * one of its aliases or its id ('alias', 'id'), or an address it has let go of
 * ('former'). Only a canonical segment needs no redirect.
 */
export type GroupHow = 'canonical' | 'respelled' | 'alias' | 'id' | 'former'

/** One group of a path: its grouping case (null for the skip), and how the path's segment led to it. */
export interface GroupStep {
  caseId: string | null
  how: GroupHow
}

/** The grouping case that one path segment leads to in a grouping set, if any: the skip, an id, or any address of a case in that set. */
async function groupStep (sql: Sql, groupSet: AlgSetId, segment: string): Promise<GroupStep | undefined> {
  const name = methodNameFromSlug(segment)
  if (name === undefined || name === '') return undefined
  if (caseKey(name) === SKIP_SEGMENT) return { caseId: null, how: decodeSegment(segment) === SKIP_SEGMENT ? 'canonical' : 'respelled' }
  const ids = enumerateCases(groupSet)?.cases.map((c) => c.id) ?? []
  // An id, in any capitalization, is the grouping case's canonical segment when it has no address of its own to go by (no name, or one that reads as the skip group); otherwise it's another way in.
  const id = ids.find((i) => caseKey(i) === caseKey(name))
  if (id !== undefined) {
    const own = groupSegment((await canonicalSpellings(sql, [groupSet])).get(groupSet), id)
    // A grouping case may be named its own id in another spelling ("5J5KT0ED", "5j5kt0ed_"), which makes that spelling canonical.
    if (caseKey(own) !== caseKey(id)) return { caseId: id, how: 'id' }
    return { caseId: id, how: isCanonicalSlug(segment, own) ? 'canonical' : 'respelled' }
  }
  const row = (await findAddresses(sql, groupSet, [caseKey(name)])).get(caseKey(name))
  if (row === undefined || !ids.includes(row.caseId)) return undefined
  if (!row.current) return { caseId: row.caseId, how: 'former' }
  if (!row.canonical) return { caseId: row.caseId, how: 'alias' }
  return { caseId: row.caseId, how: isCanonicalSlug(segment, row.spelling) ? 'canonical' : 'respelled' }
}

/**
 * The groups that a path's leading segments (one for each level of group
 * pages, from the outermost) lead to, or undefined if one of them leads to no
 * grouping case. Whether a group has cases isn't checked here.
 */
export async function resolveGroups (sql: Sql, set: AlgSetDefinition, segments: readonly string[]): Promise<GroupStep[] | undefined> {
  const levels = pagedLevels(set)
  const steps: GroupStep[] = []
  for (const [depth, segment] of segments.entries()) {
    const groupSet = levels[depth]
    if (groupSet === undefined) return undefined
    const step = await groupStep(sql, groupSet, segment)
    if (step === undefined) return undefined
    steps.push(step)
  }
  return steps
}

/** What a path through groups has to redirect with: 302 if any group segment is one a group has let go of, 301 for any other that isn't canonical, else nothing. */
export function groupRedirect (steps: readonly GroupStep[]): 301 | 302 | undefined {
  if (steps.some((s) => s.how === 'former')) return 302
  return steps.some((s) => s.how !== 'canonical') ? 301 : undefined
}

/** The case a path leads to, and the redirect it calls for (to the case's canonical URL), if any. */
export interface FoundCase {
  caseId: string
  redirect: 301 | 302 | undefined
}

/**
 * The case that the raw path segments after `/set/<set>/` lead to, if any: with
 * one segment for each level of group pages and then the case's own. It's one
 * query on the set's table when the path is an address as written. Otherwise
 * the path may go through a group by another name, or end in a case's id (in
 * any capitalization).
 *
 * A canonical address spelled exactly is served in place, as is an alias in any
 * spelling. Another spelling of a canonical address redirects for good (301),
 * and so does a path through a group by an alias or id; an address a case has
 * let go of, or a group by a former address, redirects with a 302, since
 * another case may take it. The id reaching a case with no group path is the
 * page's business (an id wins over any name), so it's left to the route.
 */
export async function findCase (sql: Sql, set: AlgSetDefinition, segments: readonly string[]): Promise<FoundCase | undefined> {
  const groupSegments = pagedLevels(set).length
  const names = segments.map(methodNameFromSlug)
  if (names.some((n) => n === undefined || n === '')) return undefined
  const keys = names.map((n) => caseKey(n ?? ''))
  if (groupSegments > 0 && segments.length === 1) {
    // An id reaches its case from the set's own path, whatever groups it's in.
    const id = (await knownCaseIds(sql, set)).find((i) => caseKey(i) === keys[0])
    return id !== undefined ? { caseId: id, redirect: undefined } : undefined
  }
  if (segments.length !== groupSegments + 1) return undefined
  const raw = keys.join('/')
  const lastKey = keys.at(-1) ?? ''
  const row = (await findAddresses(sql, set.id, [raw])).get(raw)
  /** What a row of the table calls for. */
  const fromRow = (r: AddressRow): FoundCase => {
    if (!r.current) return { caseId: r.caseId, redirect: 302 }
    if (!r.canonical) return { caseId: r.caseId, redirect: undefined }
    const spelled = r.spelling.split('/')
    return { caseId: r.caseId, redirect: segments.every((s, i) => isCanonicalSlug(s, spelled[i] ?? '')) ? undefined : 301 }
  }
  // An id beats a row of the table: a case that was once named its own id has a row there, which must not send its id's path anywhere else, and nor may a row left from before ids were checked.
  const idWins = row !== undefined && (caseKey(row.caseId) === lastKey || (enumerateCases(set.id)?.cases ?? []).some((c) => caseKey(c.id) === lastKey))
  if (row !== undefined && !idWins) return fromRow(row)
  const groups = groupSegments > 0 ? await resolveGroups(sql, set, segments.slice(0, -1)) : []
  if (groups === undefined) return undefined
  // An id, in any capitalization, under the groups its case is in.
  const id = (await knownCaseIds(sql, set)).find((i) => caseKey(i) === lastKey)
  if (id !== undefined) {
    const chain = pagedLevels(set).map((groupSet) => caseGroupIds(set.id, groupSet).get(id))
    if (chain.every((g, depth) => g === groups[depth]?.caseId)) return { caseId: id, redirect: groupRedirect(groups) }
  }
  if (groups.length === 0 || groups.every((g) => g.how === 'canonical')) return row !== undefined ? fromRow(row) : undefined
  // A path through a group by another name: the same address under the group's own.
  const own = await groupSpellings(sql, set, groups.map((g) => g.caseId))
  const key = [...own.map(caseKey), lastKey].join('/')
  const found = (await findAddresses(sql, set.id, [key])).get(key)
  if (found === undefined) return row !== undefined ? fromRow(row) : undefined
  return { caseId: found.caseId, redirect: !found.current || groups.some((g) => g.how === 'former') ? 302 : 301 }
}

// ---- Canonical addresses ----

/** The canonical addresses of the cases of some sets that have one, by set id, then case id. */
async function canonicalSpellings (sql: Sql, setIds: readonly string[]): Promise<Map<string, Map<string, string>>> {
  const rows = await sql<Array<{ set_id: string, case_id: string, spelling: string }>>`
    select set_id, case_id, spelling from case_addresses where set_id = any(${setIds as string[]}::text[]) and is_canonical`
  const out = new Map<string, Map<string, string>>()
  for (const r of rows) out.set(r.set_id, (out.get(r.set_id) ?? new Map<string, string>()).set(r.case_id, r.spelling))
  return out
}

/** A group's segment in a path, given the grouping set's canonical addresses: the grouping case's address, or its id when it has none or the address would read as the skip group. */
export function groupSegment (addresses: ReadonlyMap<string, string> | undefined, caseId: string | null): string {
  if (caseId === null) return SKIP_SEGMENT
  const address = addresses?.get(caseId)
  return address !== undefined && !address.includes('/') && caseKey(address) !== SKIP_SEGMENT ? address : caseId
}

/** The segments (as spelled, with spaces) that the groups given by their grouping cases, outermost first, have in their canonical paths. */
export async function groupSpellings (sql: Sql, set: AlgSetDefinition, groupIds: ReadonlyArray<string | null>): Promise<string[]> {
  const levels = pagedLevels(set)
  const spellings = await canonicalSpellings(sql, levels)
  return groupIds.map((id, depth) => groupSegment(spellings.get(levels[depth] ?? ''), id))
}

/**
 * What every case of a set that has one goes by in its canonical URL below
 * `/set/<set>/`, by case id, spaces not yet underscores (see `casePath`): the
 * canonical address of a named case, and for a case in a set with group pages
 * the path through its groups to its id. A case in neither has none, and its
 * URL is its id.
 */
export async function setCaseAddresses (sql: Sql, set: AlgSetDefinition): Promise<Map<string, string>> {
  const levels = pagedLevels(set)
  const spellings = await canonicalSpellings(sql, [set.id, ...levels])
  const out = new Map(spellings.get(set.id))
  if (levels.length > 0) {
    for (const c of enumerateCases(set.id)?.cases ?? []) {
      if (out.has(c.id)) continue
      const groups = levels.map((groupSet) => groupSegment(spellings.get(groupSet), caseGroupIds(set.id, groupSet).get(c.id) ?? null))
      out.set(c.id, [...groups, c.id].join('/'))
    }
  }
  return out
}

/** `setCaseAddresses` for a few sets, keyed by `${setId}/${caseId}`. */
export async function casesAddresses (sql: Sql, setIds: Iterable<string>): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const id of new Set(setIds)) {
    const set = findSet(id)
    if (set !== undefined) for (const [caseId, address] of await setCaseAddresses(sql, set)) out.set(`${id}/${caseId}`, address)
  }
  return out
}

// ---- Working out addresses ----

/** The names and records that addresses are worked out from, by set id. */
export interface NamingState {
  /** The names of each set (its name and aliases). */
  setNames: Map<string, string[]>
  /** The names of each set's cases that have a record, by case id. */
  cases: Map<string, Map<string, Names>>
}

/** Every address a set's cases have, in the given state of names. Cases the engine doesn't list have none. */
export function wantedAddresses (set: AlgSetDefinition, state: NamingState): Address[] {
  const levels = pagedLevels(set)
  const names = state.setNames.get(set.id) ?? []
  const out: Address[] = []
  for (const [caseId, r] of state.cases.get(set.id) ?? []) {
    if (r.name === null) continue
    const groups: GroupOnPath[] = []
    for (const groupSet of levels) {
      const group = caseGroupIds(set.id, groupSet).get(caseId)
      if (group === undefined) break
      groups.push(group === null ? SKIP_GROUP : groupOnPath(group, state.cases.get(groupSet)?.get(group), state.setNames.get(groupSet) ?? []))
    }
    if (groups.length !== levels.length) continue
    const c: AddressedCase = { caseId, name: r.name, aliases: r.aliases, groups }
    out.push(...caseAddresses(c, names))
  }
  return out
}

/** The state of names for some sets, as the database has it now. */
async function loadState (sql: Sql, setIds: readonly string[]): Promise<NamingState> {
  const sets = await sql<Array<{ set_id: string, name: string | null, aliases: string[] }>>`
    select distinct on (s.id) s.set_id, r.name, r.aliases
    from set_pages s join revisions r on r.set_page_id = s.id
    where s.set_id = any(${setIds as string[]}::text[]) order by s.id, r.id desc`
  const cases = await sql<Array<Names & { set_id: string, case_id: string }>>`
    select distinct on (c.id) c.set_id, c.case_id, r.name, r.aliases
    from case_pages c join revisions r on r.case_page_id = c.id
    where c.set_id = any(${setIds as string[]}::text[]) order by c.id, r.id desc`
  const state: NamingState = { setNames: new Map(), cases: new Map() }
  for (const id of setIds) state.cases.set(id, new Map())
  for (const s of sets) state.setNames.set(s.set_id, allNames(s))
  for (const c of cases) state.cases.get(c.set_id)?.set(c.case_id, { name: c.name, aliases: c.aliases })
  return state
}

async function storedRows (sql: Sql, setId: string): Promise<Map<string, StoredAddress>> {
  const rows = await sql<Array<{ key: string, case_id: string, spelling: string, is_current: boolean, is_canonical: boolean }>>`
    select key, case_id, spelling, is_current, is_canonical from case_addresses where set_id = ${setId}`
  return new Map(rows.map((r) => [r.key, { key: r.key, caseId: r.case_id, spelling: r.spelling, current: r.is_current, canonical: r.is_canonical }]))
}

/** A change of names, to be checked and written before its revision is. */
export type NamesChange =
  | { kind: 'case', setId: string, caseId: string, record: Names }
  | { kind: 'set', setId: string, record: Names }

/** A clash that a change of names would bring about, in the set whose addresses it is. */
export type SetAddressClash = AddressClash & { setId: string }

/** The advisory-lock key that writers to a set's case names take, in order of set id so that writers to several sets can't wait on each other. */
export async function lockSetNames (tx: Sql, setIds: Iterable<string>): Promise<void> {
  for (const id of [...new Set(setIds)].sort()) await tx`select pg_advisory_xact_lock(hashtextextended(${'case-names:' + id}, 0))`
}

/** The ids of the sets whose addresses a change to this set's names or cases' names can change: the set, and the sets that have its cases as groups with pages. */
export const affectedSetIds = (setId: string): string[] => [setId, ...dependentSets(setId).map((s) => s.id)]

/**
 * Bring the table in line with a change of names, in the caller's transaction,
 * and before the change's revision is written: the addresses of the set and of
 * the sets that have its cases as groups with pages (renaming a grouping case
 * moves the cases under it) are worked out as they'll be, and unless one of
 * them would be another case's address or id, the table is updated. A current
 * address that no case claims any more becomes former, and one that another
 * case claims is theirs. The caller must hold `lockSetNames` for
 * `affectedSetIds`.
 */
export async function applyAddresses (tx: Sql, change: NamesChange): Promise<SetAddressClash | undefined> {
  const sets = affectedSetIds(change.setId).flatMap((id) => findSet(id) ?? [])
  const state = await loadState(tx, [...new Set(sets.flatMap((s) => [s.id, ...pagedLevels(s)]))])
  if (change.kind === 'case') {
    const records = state.cases.get(change.setId) ?? new Map<string, Names>()
    state.cases.set(change.setId, records.set(change.caseId, change.record))
  } else {
    state.setNames.set(change.setId, allNames(change.record))
  }
  const plans: Array<{ setId: string, stored: Map<string, StoredAddress>, wanted: Address[] }> = []
  for (const set of sets) {
    const wanted = wantedAddresses(set, state)
    const stored = await storedRows(tx, set.id)
    const [clash] = addressClashes(wanted, stored, await knownCaseIds(tx, set))
    if (clash !== undefined) return { ...clash, setId: set.id }
    plans.push({ setId: set.id, stored, wanted })
  }
  for (const { setId, stored, wanted } of plans) await writeChanges(tx, setId, addressChanges(stored, wanted), stored)
  return undefined
}

async function writeChanges (tx: Sql, setId: string, { claim, release }: ReturnType<typeof addressChanges>, stored: ReadonlyMap<string, StoredAddress>): Promise<void> {
  if (release.length > 0) {
    await tx`update case_addresses set is_current = false, is_canonical = false where set_id = ${setId} and key = any(${release}::text[])`
  }
  if (claim.length === 0) return
  // A case's canonical address is one at a time: let go of the old one before the new one is written.
  const moved = claim.filter((a) => stored.get(a.key)?.canonical === true && (!a.canonical || stored.get(a.key)?.caseId !== a.caseId)).map((a) => a.key)
  if (moved.length > 0) await tx`update case_addresses set is_canonical = false where set_id = ${setId} and key = any(${moved}::text[])`
  await tx`
    insert into case_addresses (set_id, key, case_id, spelling, is_current, is_canonical)
    select ${setId}, k, i, s, true, c from unnest(${claim.map((a) => a.key)}::text[], ${claim.map((a) => a.caseId)}::text[], ${claim.map((a) => a.spelling)}::text[], ${claim.map((a) => a.canonical)}::boolean[]) as t(k, i, s, c)
    on conflict (set_id, key) do update
      set case_id = excluded.case_id, spelling = excluded.spelling, is_current = true, is_canonical = excluded.is_canonical`
}

// ---- Rebuilding from history ----

/** What a rebuild found: the table as history gives it, and every clash standing in the data as it is now. */
export interface Rebuilt {
  rows: Map<string, Map<string, StoredAddress>>
  clashes: SetAddressClash[]
}

/**
 * Replay every case and set revision in order, as saves would have kept the
 * table, under the groupings in code as they are now, to give the current and
 * former addresses. Where two cases claimed one address at some point in
 * history (which today's rules wouldn't have allowed), the first to claim it
 * kept it. `clashes` lists what still clashes in the data as it is now.
 */
export async function replayAddresses (sql: Sql): Promise<Rebuilt> {
  const state: NamingState = { setNames: new Map(), cases: new Map(ALG_SETS.map((s) => [s.id, new Map()])) }
  const rows = new Map<string, Map<string, StoredAddress>>(ALG_SETS.map((s) => [s.id, new Map()]))
  const revisions = await sql<Array<{ case_set: string | null, case_id: string | null, set_set: string | null, name: string | null, aliases: string[] }>>`
    select c.set_id as case_set, c.case_id, s.set_id as set_set, r.name, r.aliases
    from revisions r
    left join case_pages c on c.id = r.case_page_id
    left join set_pages s on s.id = r.set_page_id
    where r.case_page_id is not null or r.set_page_id is not null
    order by r.id`
  for (const r of revisions) {
    const setId = r.case_set ?? r.set_set
    if (setId === null || findSet(setId) === undefined) continue
    if (r.case_id !== null) state.cases.get(setId)?.set(r.case_id, { name: r.name, aliases: r.aliases })
    else state.setNames.set(setId, allNames({ name: r.name, aliases: r.aliases }))
    for (const id of affectedSetIds(setId)) {
      const set = findSet(id)
      const stored = rows.get(id)
      if (set !== undefined && stored !== undefined) applyChanges(stored, addressChanges(stored, wantedAddresses(set, state)))
    }
  }
  const clashes: SetAddressClash[] = []
  for (const set of ALG_SETS) {
    const wanted = wantedAddresses(set, state)
    // The ids of an unlisted set's cases come from algs, which a rebuild leaves be.
    const ids = enumerateCases(set.id)?.cases.map((c) => c.id) ?? []
    for (const clash of addressClashes(wanted, new Map(), ids)) clashes.push({ ...clash, setId: set.id })
  }
  return { rows, clashes }
}

/**
 * Replace the table with what `replayAddresses` gives. Fails, changing nothing,
 * listing the clashes that stand in today's data. It must run in a transaction,
 * which takes the locks that set saves take (the set names', then each set's
 * cases'), so a save can't commit between the replay and the rewrite and be lost.
 */
export async function rebuildAddresses (sql: postgres.TransactionSql): Promise<number> {
  await sql`select pg_advisory_xact_lock(hashtextextended('set-names', 0))`
  await lockSetNames(sql, ALG_SETS.map((s) => s.id))
  const { rows, clashes } = await replayAddresses(sql)
  if (clashes.length > 0) {
    const lines = clashes.map((c) => c.kind === 'id'
      ? `${c.setId} case ${c.caseId}: “${c.address}” is the id of case ${c.otherId}`
      : `${c.setId} case ${c.caseId}: “${c.address}” is also an address of case ${c.otherId}`)
    throw new Error(`Case addresses clash in today's data; fix these by hand, then run this again:\n${lines.join('\n')}`)
  }
  await sql`delete from case_addresses`
  let count = 0
  for (const [setId, stored] of rows) {
    const all = [...stored.values()]
    count += all.length
    if (all.length === 0) continue
    await sql`
      insert into case_addresses (set_id, key, case_id, spelling, is_current, is_canonical)
      select ${setId}, * from unnest(${all.map((a) => a.key)}::text[], ${all.map((a) => a.caseId)}::text[], ${all.map((a) => a.spelling)}::text[], ${all.map((a) => a.current)}::boolean[], ${all.map((a) => a.canonical)}::boolean[])`
  }
  return count
}
