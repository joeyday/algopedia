// Case pages live at their names, such as /set/PLL/T-perm, the way method pages
// do, and without the set's name where a name starts with it: "OLL 1" is at
// /set/OLL/1 (see "Case names" in docs/design-spec.md). A name is looked up the
// way names are compared for uniqueness within a set, with an underscore
// counting as a space, so the same key serves both.
import { allNames, cleanName, nameProblem, parseAliases, type CaseRecord, type NameProblem } from './case-names'
import { isCanonicalSlug, methodKey, methodNameFromSlug, type MethodRoute } from './method-names'

type Names = Pick<CaseRecord, 'name' | 'aliases'>

/** What two case names must differ in to be different cases of a set. */
export const caseKey = methodKey

/** Aliases from the edit form, one per line, compared as case names are: an underscore counts as a space. */
export const parseCaseAliases = (text: string, name: string | null): string[] => parseAliases(text, name, caseKey)

export type CaseNameProblem = NameProblem | { kind: 'badPath', name: string } | { kind: 'idTaken', name: string, caseId: string }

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
  // A slash or a name of only dots would be read as a different path, and a name of only underscores and spaces has no name to look up.
  const bad = allNames(r).find((n) => n.includes('/') || /^\.+$/.test(n) || caseKey(n) === '')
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
 * whose rest can't be a path (only dots).
 */
export function shortForms (name: string, setNames: readonly string[]): string[] {
  const prefixes = new Set(setNames.map(caseKey))
  const clean = cleanName(name)
  const out = new Map<string, string>()
  for (const { index } of clean.matchAll(/[ _]/g)) {
    if (!prefixes.has(caseKey(clean.slice(0, index)))) continue
    const rest = clean.slice(index).replace(/^[ _]+/, '')
    if (caseKey(rest) === '' || /^\.+$/.test(rest)) continue
    out.set(caseKey(rest), rest)
  }
  return [...out.values()].reverse()
}

/**
 * The case a URL name leads to: the one called that now, or the one with that
 * alias, or the one with that short form (of its name before an alias), or else
 * the one that most recently had that name or alias (`past`) or short form
 * (`pastShort`), both newest first. A full name or alias always beats another
 * case's short form. `via` is the alias, name or old name as the case spells it.
 */
export type FoundCase =
  | { kind: 'current', caseId: string }
  | { kind: 'alias' | 'short' | 'renamed', caseId: string, via: string }

type PastName = { caseId: string, name: string }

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
  pastShort: Iterable<PastName> = []
): FoundCase | undefined {
  const key = caseKey(name)
  const now = currentIndex([...current], setNames).get(key)
  if (now !== undefined) return now
  for (const list of [past, pastShort]) {
    for (const p of list) if (caseKey(p.name) === key) return { kind: 'renamed', caseId: p.caseId, via: p.name }
  }
  return undefined
}

/**
 * What each named case of a set goes by in its canonical URL, by case id: the
 * short form of its name, or the name itself when it has none. A short form
 * that would open another case (one with that id, name or alias, which a set
 * rename can bring about) is passed over. `caseIds` are the set's case ids.
 */
export function caseUrlNames (
  records: Iterable<[caseId: string, record: Names]>,
  setNames: readonly string[],
  caseIds: Iterable<string> = []
): Map<string, string> {
  const all = [...records]
  const index = currentIndex(all, setNames)
  const ids = new Map([...caseIds].map((id) => [caseKey(id), id]))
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
 * What a case page does with a request that a name led to. The canonical URL,
 * the full name, every alias and every other short form load in place. Another
 * spelling of the canonical URL or of the full name redirects for good (301),
 * and an old name or short form with a 302, since another case may take it.
 * `name` is the case's canonical name, `urlName` what its canonical URL spells.
 */
export function caseRoute (found: FoundCase, segment: string, name: string, urlName: string): MethodRoute {
  if (found.kind === 'renamed') return { action: 'redirect', status: 302 }
  if (isCanonicalSlug(segment, urlName) || isCanonicalSlug(segment, name)) return { action: 'serve' }
  const requested = methodNameFromSlug(segment)
  const misspelled = found.kind === 'current' || (requested !== undefined && caseKey(requested) === caseKey(urlName))
  return misspelled ? { action: 'redirect', status: 301 } : { action: 'serve' }
}

/** A way a case is reached by name: a name or alias in full, or a short form of one (`name` is the one it comes from). */
interface Address { key: string, address: string, name: string, short: boolean }

function addresses (r: Names, setNames: readonly string[]): Address[] {
  return allNames(r).flatMap((name) => [
    { key: caseKey(name), address: name, name, short: false },
    ...shortForms(name, setNames).map((address) => ({ key: caseKey(address), address, name, short: true }))
  ])
}

export type ShortFormClash = { kind: 'taken' | 'id', name: string, address: string, caseId: string }

/**
 * What a case's new names would collide with through a short form: a short form
 * of one of them matching another case's name, alias, short form or id, or one
 * of them in full matching another case's short form. (Two full names are
 * `nameClash`'s business.) Only what the save would bring about counts: an
 * address the case already has is let be, so a clash that a set rename left
 * behind doesn't stop the case being edited.
 */
export function shortFormClash (
  mine: Names,
  previous: Names,
  others: Iterable<[caseId: string, record: Names]>,
  setNames: readonly string[],
  otherIds: Iterable<string> = []
): ShortFormClash | undefined {
  const had = new Set(addresses(previous, setNames).map((a) => a.key))
  const full = new Map<string, string>()
  const short = new Map<string, string>()
  for (const [caseId, r] of others) for (const a of addresses(r, setNames)) (a.short ? short : full).set(a.key, caseId)
  const ids = new Map([...otherIds].map((id) => [caseKey(id), id]))
  for (const a of addresses(mine, setNames)) {
    if (had.has(a.key)) continue
    const id = a.short ? ids.get(a.key) : undefined
    if (id !== undefined) return { kind: 'id', name: a.name, address: a.address, caseId: id }
    const caseId = short.get(a.key) ?? (a.short ? full.get(a.key) : undefined)
    if (caseId !== undefined) return { kind: 'taken', name: a.name, address: a.address, caseId }
  }
  return undefined
}

/** The cases that have each short form under the given set names, by lookup key. */
function shortFormHolders (records: ReadonlyArray<[caseId: string, record: Names]>, setNames: readonly string[]): Map<string, Map<string, string>> {
  const holders = new Map<string, Map<string, string>>()
  for (const [caseId, r] of records) {
    for (const a of addresses(r, setNames)) {
      if (!a.short) continue
      const cases = holders.get(a.key) ?? new Map<string, string>()
      holders.set(a.key, cases.set(caseId, a.address))
    }
  }
  return holders
}

/**
 * Two cases whose short forms would newly clash if the set's names went from
 * `before` to `after`. A clash the old names already caused doesn't count.
 */
export function setShortFormClash (
  records: Iterable<[caseId: string, record: Names]>,
  before: readonly string[],
  after: readonly string[]
): { address: string, caseIds: [string, string] } | undefined {
  const all = [...records]
  const old = shortFormHolders(all, before)
  for (const [key, cases] of shortFormHolders(all, after)) {
    const added = [...cases].find(([id]) => old.get(key)?.has(id) !== true)
    // With nobody new to the short form, these cases shared it already.
    if (added === undefined) continue
    const [caseId, address] = added
    const other = [...cases.keys()].find((id) => id !== caseId)
    if (other !== undefined) return { address, caseIds: [other, caseId] }
  }
  return undefined
}

/** One revision's names, with its id, which orders revisions of every page in time. */
export interface NamedRevision extends Names { id: number }

/**
 * Every short form that cases of a set have had: each case revision's names
 * under each set revision's names that were current at the same time. Newest
 * first, as `findCaseByName` wants them. Both lists must be oldest first.
 */
export function pastShortForms (
  caseRevisions: Iterable<NamedRevision & { caseId: string }>,
  setRevisions: readonly NamedRevision[]
): Array<{ caseId: string, name: string }> {
  const byCase = new Map<string, NamedRevision[]>()
  for (const r of caseRevisions) byCase.set(r.caseId, [...(byCase.get(r.caseId) ?? []), r])
  const found: Array<{ caseId: string, name: string, at: number }> = []
  for (const [caseId, revisions] of byCase) {
    revisions.forEach((c, i) => {
      const caseEnd = revisions[i + 1]?.id ?? Infinity
      setRevisions.forEach((s, j) => {
        const setEnd = setRevisions[j + 1]?.id ?? Infinity
        if (s.id >= caseEnd || c.id >= setEnd) return
        for (const full of allNames(c)) {
          for (const name of shortForms(full, allNames(s))) found.push({ caseId, name, at: Math.max(c.id, s.id) })
        }
      })
    })
  }
  return found.sort((a, b) => b.at - a.at).map(({ caseId, name }) => ({ caseId, name }))
}
