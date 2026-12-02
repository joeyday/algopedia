// Case names: one canonical name and any number of aliases per case, each
// unique within its set (see "Case names" in docs/design-spec.md). Names are
// plain text, never Markdown.

export const NAME_LIMITS = { nameMaxChars: 60, aliasesMax: 30 }

/** A case's community record: what one revision of a case page holds. */
export interface CaseRecord {
  /** The canonical name, shown wherever the case appears; null when it has none. */
  name: string | null
  aliases: string[]
  body: string
}

export const EMPTY_CASE_RECORD: CaseRecord = { name: null, aliases: [], body: '' }

/** A name as stored: Unicode-normalized, no control characters, single spaces, trimmed. */
export function cleanName (raw: string): string {
  return raw.normalize('NFC').replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim()
}

/** What two names must differ in to count as different: "H-perm" and "h-PERM" are the same name. */
export function nameKey (name: string): string {
  return cleanName(name).normalize('NFKC').toLowerCase()
}

/**
 * Aliases from the edit form, one per line: cleaned, blanks dropped, duplicates
 * and the canonical name removed. `key` says which names count as the same.
 */
export function parseAliases (text: string, name: string | null, key: (name: string) => string = nameKey): string[] {
  const seen = new Set(name !== null ? [key(name)] : [])
  const out: string[] = []
  for (const line of text.split('\n')) {
    const alias = cleanName(line)
    if (alias === '' || seen.has(key(alias))) continue
    seen.add(key(alias))
    out.push(alias)
  }
  return out
}

/** Every name of a record, canonical first. */
export const allNames = (r: Pick<CaseRecord, 'name' | 'aliases'>): string[] => (r.name !== null ? [r.name, ...r.aliases] : r.aliases)

export type NameProblem =
  | { kind: 'aliasesWithoutName' }
  | { kind: 'tooLong', name: string }
  | { kind: 'tooManyAliases' }

/** What's wrong with a record's names on their own, before checking the rest of the set. */
export function nameProblem (r: Pick<CaseRecord, 'name' | 'aliases'>): NameProblem | undefined {
  if (r.name === null && r.aliases.length > 0) return { kind: 'aliasesWithoutName' }
  if (r.aliases.length > NAME_LIMITS.aliasesMax) return { kind: 'tooManyAliases' }
  const long = allNames(r).find((n) => [...n].length > NAME_LIMITS.nameMaxChars)
  return long !== undefined ? { kind: 'tooLong', name: long } : undefined
}

/** The first of `mine` that another case in the set already uses, with that case's id. `key` says which names count as the same. */
export function nameClash (
  mine: Pick<CaseRecord, 'name' | 'aliases'>,
  others: Iterable<[caseId: string, record: Pick<CaseRecord, 'name' | 'aliases'>]>,
  key: (name: string) => string = nameKey
): { name: string, caseId: string } | undefined {
  const taken = new Map<string, string>()
  for (const [caseId, r] of others) for (const n of allNames(r)) taken.set(key(n), caseId)
  for (const n of allNames(mine)) {
    const caseId = taken.get(key(n))
    if (caseId !== undefined) return { name: n, caseId }
  }
  return undefined
}

export const sameRecord = (a: CaseRecord, b: CaseRecord): boolean =>
  a.name === b.name && a.body === b.body && a.aliases.length === b.aliases.length && a.aliases.every((x, i) => x === b.aliases[i])
