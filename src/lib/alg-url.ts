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
 * A set page's URL: its name with spaces as underscores, like /set/PLL, which is
 * its canonical URL (pass the name it's shown by, `setLabel`). /set/<id> and
 * /page/<id> reach it too, in place, and `idPath` builds those.
 */
export const setPath = (setName: string, query = ''): string => `/set/${nameSlug(setName)}${query !== '' ? `?${query}` : ''}`
/** The URL that loads any page by its id, in place: /page/<id>. */
export const idPath = (pageId: string, query = ''): string => `/page/${pageId}${query !== '' ? `?${query}` : ''}`

/**
 * A case page's URL. `address` is its canonical address below the set's page
 * (see `setCaseAddresses`): `/set/PLL/T-perm` for a named case, spelled like a
 * method's (spaces as underscores), or `/set/ZBLL/S/23` through the groups of a
 * set with group pages. Without one it's `/set/PLL/<case id>`, which always
 * reaches the case, and is its canonical URL while it has no name. Pass the
 * name its set is shown by (`setLabel`) and the case's canonical address; every
 * link to a case should.
 */
export const casePath = (setName: string, caseId: string, query = '', address?: string | null): string =>
  `/set/${nameSlug(setName)}/${address != null && address !== '' ? address.split('/').map(nameSlug).join('/') : caseId}${query !== '' ? `?${query}` : ''}`
