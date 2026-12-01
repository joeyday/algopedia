// Alg page URLs are the canonical sequence with spaces as underscores and an
// ASCII apostrophe for primes: /alg/y_R_U_R'_[y'] is the page for y R U R′ [y′].
// Any other spelling of the same alg redirects there.
import { PRIME } from './analyzer/notation'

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
export const casePath = (setId: string, caseId: string, query = ''): string => `/set/${setId}/${caseId}${query !== '' ? `?${query}` : ''}`
