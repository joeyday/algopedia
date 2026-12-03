// Case pages live at their names, such as /set/PLL/T-perm, the way method pages
// do, and without the set's name where a name starts with it: "OLL 1" is at
// /set/OLL/1 (see "Case names" in docs/design-spec.md). A name is looked up the
// way names are compared for uniqueness within a set, with an underscore
// counting as a space, so the same key serves both.
import { allNames, cleanName, nameProblem, parseAliases, type CaseRecord, type NameProblem } from './case-names'
import { isCanonicalSlug, methodKey, methodNameFromSlug, nameSlug, type MethodRoute } from './method-names'

type Names = Pick<CaseRecord, 'name' | 'aliases'>

/** What two case names must differ in to be different cases of a set. */
export const caseKey = methodKey

/** Aliases from the edit form, one per line, compared as case names are: an underscore counts as a space. */
export const parseCaseAliases = (text: string, name: string | null): string[] => parseAliases(text, name, caseKey)

export type CaseNameProblem = NameProblem | { kind: 'badPath', name: string } | { kind: 'idTaken', name: string, caseId: string }

/** The pattern Astro matches `/set/[set]/[case]` with. */
const CASE_ROUTE = /^\/set\/([^/]+?)\/([^/]+?)\/?$/
/** How many times Astro decodes a path before refusing it with a 400. */
const MAX_DECODES = 10

/** A path as Astro's router sees it: decoded until it stops changing, or undefined if that takes too long. */
function decodedAsAstroDoes (path: string): string | undefined {
  let before = path
  let decoded = decodeURI(path)
  for (let i = 0; decoded !== before; i++) {
    if (i >= MAX_DECODES) return undefined
    before = decoded
    try {
      decoded = decodeURI(before)
    } catch {
      break
    }
  }
  return decoded
}

/**
 * Whether a case's URL spelling this name reaches the case page. Names of only
 * dots would be read as a different path. Beyond that it follows what Astro
 * does with the path: decodes it repeatedly (so "%2Ehtml" in a name ends up
 * ".html"), then strips ".html" once before routing and again while reading the
 * route's params, which fails (a 500) if that leaves no case segment.
 * tests/case-http.test.ts holds this to the built server's behaviour.
 */
export function routable (name: string): boolean {
  if (/^\.+$/.test(name)) return false
  const path = decodedAsAstroDoes(`/set/x/${nameSlug(name)}`)
  if (path === undefined) return false
  const once = path.replace(/\/index\.html$/, '/').replace(/\.html$/, '')
  const routed = CASE_ROUTE.test(path) && !CASE_ROUTE.test(once) ? path : once
  return CASE_ROUTE.test(routed.replace(/\.html$/, ''))
}

/** A path segment decoded exactly once, or undefined if it isn't valid percent-encoding. */
export function decodeSegment (segment: string): string | undefined {
  try {
    return decodeURIComponent(segment)
  } catch {
    return undefined
  }
}

/**
 * What's wrong with a case record's names, which are addresses too. `otherIds`
 * are the ids of the set's other cases: a case's id beats another case's name
 * in a URL, so no name or alias may match one (compared as the URL lookup does).
 * A case taking its own id is harmless, so leave it out of `otherIds`.
 */
export function caseNameProblem (r: Names, otherIds: Iterable<string> = []): CaseNameProblem | undefined {
  const problem = nameProblem(r)
  if (problem !== undefined) return problem
  // A slash, or a name whose URL wouldn't route, can't be a path, and a name of only underscores and spaces has no name to look up.
  const bad = allNames(r).find((n) => n.includes('/') || !routable(n) || caseKey(n) === '')
  if (bad !== undefined) return { kind: 'badPath', name: bad }
  const ids = new Map([...otherIds].map((id) => [caseKey(id), id]))
  for (const name of allNames(r)) {
    const caseId = ids.get(caseKey(name))
    if (caseId !== undefined) return { kind: 'idTaken', name, caseId }
  }
  return undefined
}

/**
 * The short forms of a case name: what's left after one of the set's names (its
 * name or an alias, never its id) and a space or underscore, so "OLL 1" in a set
 * called OLL gives "1". When several of the set's names match, the longest
 * prefix comes first. A name that is only the prefix has none, nor does one
 * whose rest can't be a path (see `routable`).
 */
export function shortForms (name: string, setNames: readonly string[]): string[] {
  const prefixes = new Set(setNames.map(caseKey))
  const clean = cleanName(name)
  const out = new Map<string, string>()
  for (const { index } of clean.matchAll(/[ _]/g)) {
    if (!prefixes.has(caseKey(clean.slice(0, index)))) continue
    const rest = clean.slice(index).replace(/^[ _]+/, '')
    if (caseKey(rest) === '' || !routable(rest)) continue
    out.set(caseKey(rest), rest)
  }
  return [...out.values()].reverse()
}

/**
 * The case a URL name leads to: the one called that now, or the one with that
 * alias, or the one with that short form (of its name before an alias), or else
 * the one that most recently had that name, alias or short form (`past`, as
 * `pastClaims` orders it). A full name or alias always beats another case's
 * short form, and so does a case's id in any capitalization: a short form that
 * another case's id matches, now or before, opens the id's case ('id'). `via`
 * is the alias, name or old name as the case spells it.
 */
export type FoundCase =
  | { kind: 'current' | 'id', caseId: string }
  | { kind: 'alias' | 'short' | 'renamed', caseId: string, via: string }

/** A name or short form (`short`) that a case has had. */
export interface PastName { caseId: string, name: string, short?: boolean }

/** Every current address of a set's cases but their ids, by lookup key; the first claim on a key wins. */
function currentIndex (records: ReadonlyArray<[caseId: string, record: Names]>, setNames: readonly string[]): Map<string, FoundCase> {
  const index = new Map<string, FoundCase>()
  const add = (address: string, found: FoundCase): void => {
    if (!index.has(caseKey(address))) index.set(caseKey(address), found)
  }
  for (const [caseId, r] of records) if (r.name !== null) add(r.name, { kind: 'current', caseId })
  for (const [caseId, r] of records) for (const via of r.aliases) add(via, { kind: 'alias', caseId, via })
  for (const [caseId, r] of records) if (r.name !== null) for (const short of shortForms(r.name, setNames)) add(short, { kind: 'short', caseId, via: r.name })
  for (const [caseId, r] of records) for (const via of r.aliases) for (const short of shortForms(via, setNames)) add(short, { kind: 'short', caseId, via })
  return index
}

export function findCaseByName (
  name: string,
  current: Iterable<[caseId: string, record: Names]>,
  past: Iterable<PastName> = [],
  setNames: readonly string[] = [],
  caseIds: Iterable<string> = []
): FoundCase | undefined {
  const key = caseKey(name)
  const owner = idsByKey(caseIds).get(key)
  /** Whether a short form of this case gives way to another case's id. */
  const reserved = (caseId: string): boolean => owner !== undefined && owner !== caseId
  const now = currentIndex([...current], setNames).get(key)
  if (now !== undefined) return now.kind === 'short' && reserved(now.caseId) ? { kind: 'id', caseId: owner ?? '' } : now
  for (const p of past) {
    if (caseKey(p.name) !== key) continue
    return p.short === true && reserved(p.caseId) ? { kind: 'id', caseId: owner ?? '' } : { kind: 'renamed', caseId: p.caseId, via: p.name }
  }
  return undefined
}

const idsByKey = (caseIds: Iterable<string>): Map<string, string> => new Map([...caseIds].map((id) => [caseKey(id), id]))

/**
 * What each named case of a set goes by in its canonical URL, by case id: the
 * short form of its name, or the name itself when it has none. A short form
 * that would open another case (one with that id, name or alias) is passed
 * over; saves refuse to bring that about, but names saved before short forms
 * existed can. `caseIds` are the set's case ids.
 */
export function caseUrlNames (
  records: Iterable<[caseId: string, record: Names]>,
  setNames: readonly string[],
  caseIds: Iterable<string> = []
): Map<string, string> {
  const all = [...records]
  const index = currentIndex(all, setNames)
  const ids = idsByKey(caseIds)
  const out = new Map<string, string>()
  for (const [caseId, r] of all) {
    if (r.name === null) continue
    const short = shortForms(r.name, setNames).find((s) =>
      (ids.get(caseKey(s)) ?? caseId) === caseId && index.get(caseKey(s))?.caseId === caseId)
    out.set(caseId, short ?? r.name)
  }
  return out
}

/**
 * What a case page does with a request that a name led to. A URL that spells
 * the canonical URL, a name, an alias or a short form exactly loads in place,
 * as does an alias in any spelling. Another spelling of the canonical URL or of
 * the canonical name redirects for good (301), and an old name or short form
 * with a 302, since another case may take it. `record` is the case's current
 * one, `urlName` what its canonical URL spells.
 */
export function caseRoute (found: FoundCase, segment: string, record: Names, setNames: readonly string[], urlName: string): MethodRoute {
  if (found.kind === 'renamed') return { action: 'redirect', status: 302 }
  if (found.kind === 'alias' || found.kind === 'id') return { action: 'serve' }
  const exact = [urlName, ...addresses(record, setNames).map((a) => a.address)]
  if (exact.some((name) => isCanonicalSlug(segment, name))) return { action: 'serve' }
  const requested = methodNameFromSlug(segment)
  const misspelled = found.kind === 'current' || (requested !== undefined && caseKey(requested) === caseKey(urlName))
  return misspelled ? { action: 'redirect', status: 301 } : { action: 'serve' }
}

/**
 * A way a case is reached by name: a name or alias in full, or a short form of
 * one (`name` is the one it comes from). The kind says which claim wins.
 */
interface Address { key: string, address: string, name: string, kind: 'full' | 'nameShort' | 'aliasShort' }

function addresses (r: Names, setNames: readonly string[]): Address[] {
  return allNames(r).flatMap((name) => [
    { key: caseKey(name), address: name, name, kind: 'full' as const },
    ...shortForms(name, setNames).map((address) =>
      ({ key: caseKey(address), address, name, kind: name === r.name ? 'nameShort' as const : 'aliasShort' as const }))
  ])
}

export type ShortFormClash = { kind: 'taken' | 'id', name: string, address: string, caseId: string }

/**
 * What a case's new names would collide with through a short form: a short form
 * of one of them matching another case's name, alias, short form or id, or one
 * of them in full matching another case's short form. (Two full names are
 * `nameClash`'s business.) Only what the save would bring about counts: a claim
 * the case already makes on an address, in the same way, is let be, so a clash
 * left from before doesn't stop the case being edited.
 */
export function shortFormClash (
  mine: Names,
  previous: Names,
  others: Iterable<[caseId: string, record: Names]>,
  setNames: readonly string[],
  otherIds: Iterable<string> = []
): ShortFormClash | undefined {
  const claim = (a: Address): string => `${a.kind} ${a.key}`
  const had = new Set(addresses(previous, setNames).map(claim))
  const full = new Map<string, string>()
  const short = new Map<string, string>()
  for (const [caseId, r] of others) for (const a of addresses(r, setNames)) (a.kind === 'full' ? full : short).set(a.key, caseId)
  const ids = idsByKey(otherIds)
  for (const a of addresses(mine, setNames)) {
    if (had.has(claim(a))) continue
    const isShort = a.kind !== 'full'
    const id = isShort ? ids.get(a.key) : undefined
    if (id !== undefined) return { kind: 'id', name: a.name, address: a.address, caseId: id }
    const caseId = short.get(a.key) ?? (isShort ? full.get(a.key) : undefined)
    if (caseId !== undefined) return { kind: 'taken', name: a.name, address: a.address, caseId }
  }
  return undefined
}

/** The cases that claim each short form under the given set names, by lookup key. */
function shortFormHolders (
  records: ReadonlyArray<[caseId: string, record: Names]>,
  setNames: readonly string[]
): Map<string, Array<{ caseId: string, address: string, kind: Address['kind'] }>> {
  const holders = new Map<string, Array<{ caseId: string, address: string, kind: Address['kind'] }>>()
  for (const [caseId, r] of records) {
    for (const { key, address, kind } of addresses(r, setNames)) {
      if (kind === 'full') continue
      const claims = holders.get(key)
      if (claims === undefined) holders.set(key, [{ caseId, address, kind }])
      else claims.push({ caseId, address, kind })
    }
  }
  return holders
}

/**
 * What a set's new names would do to a short form: make one case's collide with
 * another's id ('id'), name or alias ('name') or short form ('short'), with
 * `caseIds` the case with the new claim, then the other; or change which of the
 * cases sharing an address it opens ('moved'), `caseIds` the new one, then the
 * old.
 */
export interface SetShortFormClash { kind: 'id' | 'name' | 'short' | 'moved', address: string, caseIds: [string, string] }

/**
 * The first such change that the set's names going from `before` to `after`
 * would bring about. As for a case save, a claim already made on an address in
 * the same way is let be, so a clash left from before doesn't count unless the
 * address would open another of the cases in it. An address may pass from a case
 * to one that never shared it, as when the set swaps one name for another. `caseIds` are the set's case ids.
 */
export function setShortFormClash (
  records: Iterable<[caseId: string, record: Names]>,
  before: readonly string[],
  after: readonly string[],
  caseIds: Iterable<string> = []
): SetShortFormClash | undefined {
  const all = [...records]
  const old = shortFormHolders(all, before)
  const next = shortFormHolders(all, after)
  const ids = idsByKey(caseIds)
  for (const [key, claims] of next) {
    for (const { caseId, address, kind } of claims) {
      if (old.get(key)?.some((c) => c.caseId === caseId && c.kind === kind) === true) continue
      const clash = (what: SetShortFormClash['kind'], other: string): SetShortFormClash => ({ kind: what, address, caseIds: [caseId, other] })
      const id = ids.get(key)
      if (id !== undefined && id !== caseId) return clash('id', id)
      const named = all.find(([other, r]) => other !== caseId && allNames(r).some((n) => caseKey(n) === key))
      if (named !== undefined) return clash('name', named[0])
      const sharing = claims.find((c) => c.caseId !== caseId)
      if (sharing !== undefined) return clash('short', sharing.caseId)
    }
  }
  // Dropping names alone can change which of the cases sharing an address it opens.
  const was = currentIndex(all, before)
  const now = currentIndex(all, after)
  for (const [key, claims] of old) {
    // An id keeps its address whoever else claims it, and a full name doesn't depend on the set's.
    if (ids.has(key)) continue
    const from = was.get(key)?.caseId
    const to = now.get(key)?.caseId
    if (from !== undefined && to !== undefined && from !== to && claims.some((c) => c.caseId === to)) return { kind: 'moved', address: claims[0]?.address ?? key, caseIds: [to, from] }
  }
  return undefined
}

/** One revision's names, with its id, which orders revisions of every page in time. */
export interface NamedRevision extends Names { id: number }

/**
 * Every name, alias and short form that cases of a set have had, the one let go
 * of most recently first, as `findCaseByName` wants them. Claims let go of at
 * once come in the order that decided which case the URL served while they
 * stood: names, aliases, short forms of names, then of aliases, and among equals
 * the case listed first. A case had the short forms its names gave under the
 * set names current at the same time. Each case's revisions must be oldest
 * first and the cases in the order their pages were made, and the set's
 * revisions oldest first.
 */
export function pastClaims (
  caseRevisions: Iterable<NamedRevision & { caseId: string }>,
  setRevisions: readonly NamedRevision[]
): Array<Required<PastName>> {
  const byCase = new Map<string, NamedRevision[]>()
  for (const r of caseRevisions) {
    const revisions = byCase.get(r.caseId)
    if (revisions === undefined) byCase.set(r.caseId, [r])
    else revisions.push(r)
  }
  const rank: Record<Address['kind'] | 'alias', number> = { full: 0, alias: 1, nameShort: 2, aliasShort: 3 }
  const found: Array<Required<PastName> & { until: number, rank: number }> = []
  for (const [caseId, revisions] of byCase) {
    revisions.forEach((c, i) => {
      const caseEnd = revisions[i + 1]?.id ?? Number.MAX_SAFE_INTEGER
      for (const name of allNames(c)) found.push({ caseId, name, short: false, until: caseEnd, rank: name === c.name ? rank.full : rank.alias })
      setRevisions.forEach((s, j) => {
        const setEnd = setRevisions[j + 1]?.id ?? Number.MAX_SAFE_INTEGER
        if (s.id >= caseEnd || c.id >= setEnd) return
        for (const { address, kind } of addresses(c, allNames(s))) {
          if (kind !== 'full') found.push({ caseId, name: address, short: true, until: Math.min(caseEnd, setEnd), rank: rank[kind] })
        }
      })
    })
  }
  // The sort is stable, so equals stay in the order of the cases.
  return found
    .sort((a, b) => a.until === b.until ? a.rank - b.rank : b.until - a.until)
    .map(({ caseId, name, short }) => ({ caseId, name, short }))
}
