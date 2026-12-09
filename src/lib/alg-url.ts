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

export const setPath = (setId: string, query = ''): string => `/set/${setId}${query !== '' ? `?${query}` : ''}`
/**
 * A case page's URL. `address` is its canonical address below the set's page
 * (see `setCaseAddresses`): `/set/PLL/T-perm` for a named case, spelled like a
 * method's (spaces as underscores), or `/set/ZBLL/S/23` through the groups of a
 * set with group pages. Without one it's `/set/PLL/<case id>`, which always
 * reaches the case. Pass the case's canonical address; every link to a case should.
 */
export const casePath = (setId: string, caseId: string, query = '', address?: string | null): string =>
  `/set/${setId}/${address != null && address !== '' ? address.split('/').map(nameSlug).join('/') : caseId}${query !== '' ? `?${query}` : ''}`
