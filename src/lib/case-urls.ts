// Case pages live at their names, such as /puzzle/3x3x3/set/PLL/T-perm, the way method pages
// do, and without the set's name where a name starts with it: "OLL 1" is at
// /puzzle/3x3x3/set/OLL/1 (see "Case names" and "Case addresses" in docs/design-spec.md). A
// name is looked up the way names are compared for uniqueness within a set,
// with an underscore counting as a space, so the same key serves both. What
// addresses a case has is worked out in ./case-addresses.
import { allNames, cleanName, nameProblem, parseAliases, type CaseRecord, type NameProblem } from './case-names'
import { methodKey, nameSlug } from './method-names'

type Names = Pick<CaseRecord, 'name' | 'aliases'>

/** What two case names must differ in to be different cases of a set. */
export const caseKey = methodKey

/** Aliases from the edit form, one per line, compared as case names are: an underscore counts as a space. */
export const parseCaseAliases = (text: string, name: string | null): string[] => parseAliases(text, name, caseKey)

export type CaseNameProblem = NameProblem | { kind: 'badPath', name: string } | { kind: 'idTaken', name: string, caseId: string }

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
 * Whether a case's URL ending in this name reaches the case page. Names of only
 * dots would be read as a different path, and Astro decodes a path repeatedly
 * (so "%2Ehtml" in a name ends up ".html") and refuses one that takes more than
 * ten decodes (a 400). Anything else reaches the route, which reads the raw
 * path. tests/case-http.test.ts holds this to the built server's behaviour, at
 * the top of a set and below its groups.
 */
export function routable (name: string): boolean {
  if (/^\.+$/.test(name)) return false
  return decodedAsAstroDoes(`/puzzle/x/set/x/${nameSlug(name)}`) !== undefined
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
 * Saves also refuse a name that is any page's id, a case's own included (see
 * `nameTakenAsId`), so `otherIds` only gives the set's own message for the others.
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
 * What's left of a case name after one of the given names (a set's, or a
 * group's) is cut from its front, with any spaces and underscores at the front
 * of the rest dropped: "OLL A", "OLL_A" and "OLLA" in a set called OLL all give
 * "A". Letters and digits count like any other character, so a word that merely
 * starts with a prefix is cut too (see #75). When several names match, the
 * longest wins. A name that is only the prefix has no rest, and nor does one
 * whose rest can't be a path (see `routable`), which gives way to a shorter
 * prefix.
 */
export function stripPrefix (name: string, prefixes: readonly string[]): string | undefined {
  const keys = new Set(prefixes.map(caseKey))
  keys.delete('')
  if (keys.size === 0) return undefined
  const clean = cleanName(name)
  // A name that is a whole prefix is only the prefix, even if a shorter one would cut it.
  if (keys.has(caseKey(clean))) return undefined
  for (let i = clean.length - 1; i > 0; i--) {
    if (!keys.has(caseKey(clean.slice(0, i)))) continue
    const rest = clean.slice(i).replace(/^[ _]+/, '')
    if (caseKey(rest) !== '' && routable(rest)) return rest
  }
  return undefined
}
