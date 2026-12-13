// Solve methods: a community name and aliases, the alg sets the method uses in
// order, and community text (see "Methods" in docs/design-spec.md). A method
// page lives at its name, Wikipedia style, and its aliases load the same page in
// place, so a name is required and every name and alias is unique among the methods
// of its puzzle (see "Puzzles" in docs/design-spec.md).
import { NAME_LIMITS, cleanName, nameKey, parseAliases } from './case-names'

/** A method's community record: what one revision of a method page holds. */
export interface MethodRecord {
  /** The puzzle the method is on (the id of its `puzzles` row), which is part of its revision. */
  puzzleId: number
  /** The name the page lives at and is shown by. */
  name: string
  /** Other names for it, such as Fridrich for CFOP. Each leads to its page. */
  aliases: string[]
  /** Alg set ids, in the order the method uses them. */
  setIds: string[]
  body: string
}

/**
 * What two method names must differ in to be different pages. Like case names,
 * but an underscore counts as a space, since URLs spell spaces as underscores.
 */
export function methodKey (name: string): string {
  return nameKey(name.replaceAll('_', ' '))
}

/** The methods that use a set, by name. The given methods' current records are what count, so a method that dropped the set isn't listed. */
export function methodsUsingSet<M extends Pick<MethodRecord, 'name' | 'setIds'>> (methods: readonly M[], setId: string): M[] {
  return methods.filter((m) => m.setIds.includes(setId)).sort((a, b) => a.name.localeCompare(b.name))
}

/** A name as a URL path segment: spaces as underscores, then percent-encoded. */
export const nameSlug = (name: string): string => encodeURIComponent(name.replaceAll(' ', '_'))

/** A method page's URL: below its puzzle's, with its name's spaces as underscores, like /puzzle/3x3x3/method/CFOP or /puzzle/3x3x3/method/Petrus_method. `puzzlePrefix` is the puzzle's path (`puzzlePath`). */
export function methodPath (puzzlePrefix: string, name: string, query = ''): string {
  return `${puzzlePrefix}/method/${nameSlug(name)}${query !== '' ? `?${query}` : ''}`
}

/** The name a method path's last segment spells, or undefined if it isn't valid percent-encoding. */
export function methodNameFromSlug (slug: string): string | undefined {
  try {
    return cleanName(decodeURIComponent(slug).replaceAll('_', ' '))
  } catch {
    return undefined
  }
}

/**
 * Whether a path segment is exactly how a method's page spells its name, so
 * other spellings (/puzzle/3x3x3/method/cfop, …/method/Petrus%20method) can redirect there.
 * Compared decoded, since clients percent-encode differently.
 */
export function isCanonicalSlug (slug: string, name: string): boolean {
  try {
    return decodeURIComponent(slug) === name.replaceAll(' ', '_')
  } catch {
    return false
  }
}

/**
 * What a method page does with a request, given what the URL led to. A current
 * name or alias is served in place, and a spelling of the name that isn't the
 * name's own redirects for good (301). An old name or alias redirects with a
 * 302, since another method may take it later.
 */
export type MethodRoute = { action: 'serve' } | { action: 'redirect', status: 301 | 302 }

export function methodRoute (found: { kind: 'current' | 'alias' | 'renamed', method: { name: string } }, slug: string): MethodRoute {
  if (found.kind === 'renamed') return { action: 'redirect', status: 302 }
  if (found.kind === 'current' && !isCanonicalSlug(slug, found.method.name)) return { action: 'redirect', status: 301 }
  return { action: 'serve' }
}

/** Aliases from the edit form, one per line, as for cases but with an underscore counting as a space. */
export const parseMethodAliases = (text: string, name: string): string[] => parseAliases(text, name, methodKey)

/** Every name of a method, its name first. */
export const allMethodNames = (r: Pick<MethodRecord, 'name' | 'aliases'>): string[] => [r.name, ...r.aliases]

export type MethodNameProblem =
  | { kind: 'missing' }
  | { kind: 'tooManyAliases' }
  | { kind: 'tooLong', name: string }
  | { kind: 'badPath', name: string }

/** What's wrong with a record's cleaned names on their own, before checking the other methods. */
export function methodNameProblem (r: Pick<MethodRecord, 'name' | 'aliases'>): MethodNameProblem | undefined {
  if (r.name === '') return { kind: 'missing' }
  if (r.aliases.length > NAME_LIMITS.aliasesMax) return { kind: 'tooManyAliases' }
  for (const name of allMethodNames(r)) {
    if ([...name].length > NAME_LIMITS.nameMaxChars) return { kind: 'tooLong', name }
    // Every name is an address too, and a slash or a name of only dots would be read as a different path.
    if (name.includes('/') || /^\.+$/.test(name)) return { kind: 'badPath', name }
  }
  return undefined
}

/** The set ids from the edit form, in order: only sets that exist, each once. */
export function parseSetIds (values: Iterable<string>, known: ReadonlySet<string>): string[] {
  const out: string[] = []
  for (const id of values) if (known.has(id) && !out.includes(id)) out.push(id)
  return out
}

/** The first of `mine` that another method already goes by, as its name or an alias, with that method's id. */
export function methodNameClash<Id> (
  mine: Pick<MethodRecord, 'name' | 'aliases'>,
  self: Id | undefined,
  others: Iterable<[id: Id, record: Pick<MethodRecord, 'name' | 'aliases'>]>
): { name: string, id: Id } | undefined {
  const taken = new Map<string, Id>()
  for (const [id, r] of others) if (id !== self) for (const n of allMethodNames(r)) taken.set(methodKey(n), id)
  for (const name of allMethodNames(mine)) {
    const id = taken.get(methodKey(name))
    if (id !== undefined) return { name, id }
  }
  return undefined
}

const sameList = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

export const sameMethodRecord = (a: MethodRecord, b: MethodRecord): boolean =>
  a.puzzleId === b.puzzleId && a.name === b.name && a.body === b.body && sameList(a.aliases, b.aliases) && sameList(a.setIds, b.setIds)
