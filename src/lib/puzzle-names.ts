// Puzzles: a community name and aliases and community text, like a method's
// (see "Puzzles" in docs/design-spec.md). A puzzle page lives at its current
// name, Wikipedia style, and its aliases load the same page in place, so every
// name and alias is unique across puzzles, under the rules for method names.
// What differs is how a name is spelled: in the page's name and what's stored
// `×` is the multiplication sign, and in a URL it's an ASCII `x`, the way a
// prime is an apostrophe in an alg's (/puzzle/3x3x3).
import { cleanName, parseAliases } from './case-names'
import { decodeSegment } from './case-urls'
import { methodKey, methodNameProblem, nameSlug, type MethodNameProblem } from './method-names'

/** A puzzle's community record: what one revision of a puzzle page holds. */
export interface PuzzleRecord {
  /** The name the page lives at and is shown by. */
  name: string
  /** Other names for it. Each leads to its page. */
  aliases: string[]
  body: string
}

export const TIMES = '×'

/** Reads an ASCII `x` (or `X`) between two digits as the multiplication sign, and leaves any other x alone, so Pyraminx keeps its x. */
export const readTimes = (text: string): string => text.replace(/(?<=\p{Nd})[xX](?=\p{Nd})/gu, TIMES)

/** Spells the multiplication signs between digits as an ASCII `x`, as URLs do. */
export const spellTimes = (text: string): string => text.replace(/(?<=\p{Nd})×(?=\p{Nd})/gu, 'x')

/** A name from a form or a URL, cleaned and with its multiplication signs read. */
export const cleanPuzzleName = (raw: string): string => readTimes(cleanName(raw))

/** What two puzzle names must differ in to be different puzzles: as method names are compared, once an `x` between digits, in any capitalization, is a `×`. */
export const puzzleKey = (name: string): string => readTimes(methodKey(name))

/** Aliases from the edit form, one per line, as for methods, with their multiplication signs read. */
export const parsePuzzleAliases = (text: string, name: string): string[] => parseAliases(readTimes(text), name, puzzleKey)

/** A puzzle name as a URL path segment: the multiplication signs as `x`, spaces as underscores, then percent-encoded. */
export const puzzleSlug = (name: string): string => nameSlug(spellTimes(name))

/** A puzzle page's URL: /puzzle/3x3x3, or /puzzle/Square-1 */
export const puzzlePath = (name: string, query = ''): string => `/puzzle/${puzzleSlug(name)}${query !== '' ? `?${query}` : ''}`

/** The name a puzzle path's segment spells, or undefined if it isn't valid percent-encoding. */
export function puzzleNameFromSlug (slug: string): string | undefined {
  const decoded = decodeSegment(slug)
  return decoded !== undefined ? cleanPuzzleName(decoded.replaceAll('_', ' ')) : undefined
}

/** Whether a path segment is exactly how a puzzle's page spells its name, so other spellings (/puzzle/3×3×3, /puzzle/3X3X3) can redirect there. */
export function isCanonicalPuzzleSlug (slug: string, name: string): boolean {
  return decodeSegment(slug) === spellTimes(name).replaceAll(' ', '_')
}

/**
 * What a puzzle's path does with a request, given what the URL led to: the same
 * as for a method. A current name or alias is served in place, a spelling of
 * the name that isn't its own redirects for good (301), and an old name or
 * alias redirects with a 302, since another puzzle may take it later.
 */
export type PuzzleRoute = { action: 'serve' } | { action: 'redirect', status: 301 | 302 }

export function puzzleRoute (found: { kind: 'current' | 'alias' | 'renamed', puzzle: { name: string } }, slug: string): PuzzleRoute {
  if (found.kind === 'renamed') return { action: 'redirect', status: 302 }
  if (found.kind === 'current' && !isCanonicalPuzzleSlug(slug, found.puzzle.name)) return { action: 'redirect', status: 301 }
  return { action: 'serve' }
}

/** Every name of a puzzle, its name first. */
export const allPuzzleNames = (r: Pick<PuzzleRecord, 'name' | 'aliases'>): string[] => [r.name, ...r.aliases]

/** What's wrong with a puzzle's cleaned names on their own, before checking the other puzzles: the rules for a method's. */
export const puzzleNameProblem = (r: Pick<PuzzleRecord, 'name' | 'aliases'>): MethodNameProblem | undefined => methodNameProblem(r)

const sameList = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

export const samePuzzleRecord = (a: PuzzleRecord, b: PuzzleRecord): boolean =>
  a.name === b.name && a.body === b.body && sameList(a.aliases, b.aliases)

/** The first of `mine` that another puzzle already goes by, as its name or an alias, with that puzzle's id. */
export function puzzleNameClash<Id> (
  mine: Pick<PuzzleRecord, 'name' | 'aliases'>,
  self: Id | undefined,
  others: Iterable<[id: Id, record: Pick<PuzzleRecord, 'name' | 'aliases'>]>
): { name: string, id: Id } | undefined {
  const taken = new Map<string, Id>()
  for (const [id, r] of others) if (id !== self) for (const n of allPuzzleNames(r)) taken.set(puzzleKey(n), id)
  for (const name of allPuzzleNames(mine)) {
    const id = taken.get(puzzleKey(name))
    if (id !== undefined) return { name, id }
  }
  return undefined
}
