// Set names: one name per set, unique across sets (see "Set names" in
// docs/design-spec.md). Names are plain text, cleaned and compared the same way
// as case names.
import { NAME_LIMITS, nameKey } from './case-names'

/** A set's community record: what one revision of a set page holds. */
export interface SetRecord {
  /** The name shown wherever the set appears; null when it has none. */
  name: string | null
  body: string
}

export const EMPTY_SET_RECORD: SetRecord = { name: null, body: '' }

/** How a set is shown: by its name, or by its id when it has none. */
export const setLabel = (setId: string, name: string | null | undefined): string => name ?? setId

/** The name itself, if it's too long. */
export function setNameTooLong (name: string | null): boolean {
  return name !== null && [...name].length > NAME_LIMITS.nameMaxChars
}

/**
 * The other set that already goes by `name`, if any. A set name can't match
 * another set's name, or another set's id, since an unnamed set is shown by its id.
 */
export function setNameClash (
  name: string | null,
  setId: string,
  others: Iterable<[setId: string, name: string | null]>
): string | undefined {
  if (name === null) return undefined
  const key = nameKey(name)
  for (const [id, other] of others) {
    if (id === setId) continue
    if (nameKey(id) === key || (other !== null && nameKey(other) === key)) return id
  }
  return undefined
}

export const sameSetRecord = (a: SetRecord, b: SetRecord): boolean => a.name === b.name && a.body === b.body
