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

/** What's wrong with a case record's names on their own, before checking the rest of the set. */
export function caseNameProblem (r: Names): NameProblem | { kind: 'badPath', name: string } | undefined {
  const problem = nameProblem(r)
  if (problem !== undefined) return problem
  // Every name is an address too, and a slash or a name of only dots would be read as a different path.
  const bad = allNames(r).find((n) => n.includes('/') || /^\.+$/.test(n))
  return bad !== undefined ? { kind: 'badPath', name: bad } : undefined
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
