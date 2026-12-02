// Case pages live at their names, such as /set/PLL/T-perm, the way method pages
// do (see "Case names" in docs/design-spec.md). A name is looked up the way
// names are compared for uniqueness within a set, with an underscore counting
// as a space, so the same key serves both.
import { allNames, nameProblem, parseAliases, type CaseRecord, type NameProblem } from './case-names'
import { methodKey } from './method-names'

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
 * The case a URL name leads to: the one called that now, or the one with that
 * alias, or else the one that most recently had that name or alias (`past`,
 * newest first). `via` is the alias or old name as the case spells it.
 */
export type FoundCase =
  | { kind: 'current', caseId: string }
  | { kind: 'alias' | 'renamed', caseId: string, via: string }

export function findCaseByName (
  name: string,
  current: Iterable<[caseId: string, record: Names]>,
  past: Iterable<{ caseId: string, name: string }> = []
): FoundCase | undefined {
  const key = caseKey(name)
  const records = [...current]
  const now = records.find(([, r]) => r.name !== null && caseKey(r.name) === key)
  if (now !== undefined) return { kind: 'current', caseId: now[0] }
  for (const [caseId, r] of records) {
    const via = r.aliases.find((a) => caseKey(a) === key)
    if (via !== undefined) return { kind: 'alias', caseId, via }
  }
  for (const p of past) if (caseKey(p.name) === key) return { kind: 'renamed', caseId: p.caseId, via: p.name }
  return undefined
}
