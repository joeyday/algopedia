// Page ids (see "Page ids" in docs/design-spec.md): every alg, set, case, method
// and puzzle has one, assigned when the page is created and never changed or
// reused, and no two pages share one, whatever their kind. An id is eight
// random characters, each a lowercase letter or a digit: 36^8 is about 2.8
// trillion of them. This is the pure part; assigning one is in
// ./server/page-ids.
import { methodKey } from './method-names'

export type PageKind = 'alg' | 'set' | 'case' | 'method' | 'puzzle'

export const PAGE_ID_LENGTH = 8
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** Whether a string has the shape of a page id, exactly as stored (lowercase). */
export const isPageId = (s: string): boolean => /^[a-z0-9]{8}$/.test(s)

/** An unbiased random integer in [0, n), from the platform's secure random numbers. */
function randomBelow (n: number): number {
  const limit = 2 ** 32 - (2 ** 32 % n)
  const one = new Uint32Array(1)
  for (;;) {
    crypto.getRandomValues(one)
    const [v = 0] = one
    if (v < limit) return v % n
  }
}

/** A new random id. `random` returns an integer in [0, n), and is only replaced in tests. */
export function randomPageId (random: (n: number) => number = randomBelow): string {
  let id = ''
  for (let i = 0; i < PAGE_ID_LENGTH; i++) id += ALPHABET.charAt(random(ALPHABET.length))
  return id
}

/**
 * The id a name or alias would be if it were one: compared the way names are
 * (case, accents and compatibility forms folded away, an underscore counting as
 * a space), so "ABCD1234" and a fullwidth spelling of it both give "abcd1234".
 * Undefined when the name can't be an id.
 */
export function idLookalike (name: string): string | undefined {
  // A × is an x in an id, as in a URL (a puzzle called 10×10×10 is /puzzle/10x10x10).
  const key = methodKey(name).replaceAll('×', 'x')
  return isPageId(key) ? key : undefined
}
