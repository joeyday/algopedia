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
 * A case page's URL: `/set/PLL/T-perm` for a named case, spelled like a method's
 * (spaces as underscores), or `/set/PLL/<case id>` when it has no name. Pass the
 * case's current canonical name; every link to a case should.
 */
export const casePath = (setId: string, caseId: string, query = '', name?: string | null): string =>
  `/set/${setId}/${name != null && name !== '' ? nameSlug(name) : caseId}${query !== '' ? `?${query}` : ''}`
