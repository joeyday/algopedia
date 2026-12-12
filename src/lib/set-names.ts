// Set names: one name and any number of aliases per set, unique across sets
// (see "Set names" in docs/design-spec.md). Names are plain text, cleaned
// and limited like case names, and compared like method names (an underscore
// counts as a space), since a set's page lives at any of them.
import { ALG_SETS } from './analyzer/sets'
import { setDescriptions } from '../copy'
import { allNames, nameProblem, parseAliases, type NameProblem } from './case-names'
import { methodKey } from './method-names'

/** A set's description, by the set's id, from the copy (which keys them by the names the sets were built with). */
export const setDescription = (setId: string): string | undefined => setDescriptions[ALG_SETS.find((s) => s.id === setId)?.name ?? '']

/** A set's community record: what one revision of a set page holds. */
export interface SetRecord {
  /** The name shown wherever the set appears; null when it has none. */
  name: string | null
  /** Other names for it. Need a name, as a case's do. */
  aliases: string[]
  body: string
}

export const EMPTY_SET_RECORD: SetRecord = { name: null, aliases: [], body: '' }

/** How a set is shown: by its name, or by the name it was built with when it has none. */
export const setLabel = (setId: string, name: string | null | undefined): string => name ?? ALG_SETS.find((s) => s.id === setId)?.name ?? setId

/**
 * The first of `mine` (name or alias) that another set already goes by, with
 * that set's id. A name or alias can't match another set's name or alias (the
 * name a set was built with counts as one: see `setNameRecords`). Names that
 * look like page ids are refused elsewhere, whatever page the id is of.
 */
export function setNameClash (
  mine: Pick<SetRecord, 'name' | 'aliases'>,
  setId: string,
  others: Iterable<[setId: string, record: Pick<SetRecord, 'name' | 'aliases'>]>
): { name: string, setId: string } | undefined {
  const taken = new Map<string, string>()
  for (const [id, r] of others) {
    if (id === setId) continue
    for (const n of allNames(r)) taken.set(methodKey(n), id)
  }
  for (const n of allNames(mine)) {
    const id = taken.get(methodKey(n))
    if (id !== undefined) return { name: n, setId: id }
  }
  return undefined
}

/**
 * The set that a URL name or alias leads to: compared the way names are for
 * uniqueness, with an underscore counting as a space, as `setNameClash` does.
 */
export function setIdForName (
  name: string,
  sets: Iterable<[setId: string, record: Pick<SetRecord, 'name' | 'aliases'>]>
): string | undefined {
  const key = methodKey(name)
  const all = [...sets]
  return all.find(([, r]) => allNames(r).some((n) => methodKey(n) === key))?.[0]
}

/** What's wrong with a set record's names on their own, before checking the other sets. */
export function setNameProblem (r: Pick<SetRecord, 'name' | 'aliases'>): NameProblem | { kind: 'badPath', name: string } | undefined {
  const problem = nameProblem(r)
  if (problem !== undefined) return problem
  // Every name is an address too, and a slash or a name of only dots would be read as a different path.
  const bad = allNames(r).find((n) => n.includes('/') || /^\.+$/.test(n))
  return bad !== undefined ? { kind: 'badPath', name: bad } : undefined
}

/** Aliases from the edit form, one per line, compared as set names are: an underscore counts as a space. */
export const parseSetAliases = (text: string, name: string | null): string[] => parseAliases(text, name, methodKey)

export const sameSetRecord = (a: SetRecord, b: SetRecord): boolean =>
  a.name === b.name && a.body === b.body && a.aliases.length === b.aliases.length && a.aliases.every((x, i) => x === b.aliases[i])
