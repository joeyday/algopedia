// Alg page URLs are the canonical sequence with spaces as underscores and an
// ASCII apostrophe for primes: /alg/y_R_U_R'_[y'] is the page for y R U R′ [y′].
// Any other spelling of the same alg redirects there.
import { PRIME } from './analyzer/notation'
import { nameSlug } from './method-names'

export function algSlug (canonical: string): string {
  return canonical.replaceAll(' ', '_').replaceAll(PRIME, "'")
}

export function algPath (canonical: string, query = ''): string {
  const slug = algSlug(canonical).replaceAll('[', '%5B').replaceAll(']', '%5D')
  return `/alg/${slug}${query !== '' ? `?${query}` : ''}`
}

export function slugToInput (slug: string): string {
  return slug.replaceAll('_', ' ')
}

/**
 * A set page's URL: below its puzzle's, by its name with spaces as underscores, like
 * /puzzle/3x3x3/set/PLL, which is its canonical URL (pass the puzzle's path, `puzzlePath`,
 * and the name the set is shown by, `setLabel`). The set's id reaches it too, in place,
 * and `idPath` builds a page's id URL.
 */
export const setPath = (puzzlePrefix: string, setName: string, query = ''): string => `${puzzlePrefix}/set/${nameSlug(setName)}${query !== '' ? `?${query}` : ''}`
/** The URL that loads any page by its id, in place: /page/<id>. */
export const idPath = (pageId: string, query = ''): string => `/page/${pageId}${query !== '' ? `?${query}` : ''}`

/**
 * A case page's URL. `address` is its canonical address below the set's page
 * (see `setCaseAddresses`): `/puzzle/3x3x3/set/PLL/T-perm` for a named case,
 * spelled like a method's (spaces as underscores), or `/puzzle/3x3x3/set/ZBLL/S/23`
 * through the groups of a set with group pages. Without one it's
 * `…/set/PLL/<case id>`, which always reaches the case, and is its canonical URL
 * while it has no name. Pass the puzzle's path, the name its set is shown by
 * (`setLabel`) and the case's canonical address; every link to a case should.
 */
export const casePath = (puzzlePrefix: string, setName: string, caseId: string, query = '', address?: string | null): string =>
  `${setPath(puzzlePrefix, setName)}/${address != null && address !== '' ? address.split('/').map(nameSlug).join('/') : caseId}${query !== '' ? `?${query}` : ''}`
