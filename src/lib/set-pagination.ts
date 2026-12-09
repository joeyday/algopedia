// Splitting a long ungrouped set's cases into pages (see "Long sets" in
// docs/design-spec.md).

/** The most cases a page of an ungrouped set lists. */
export const PAGE_LIMIT = 96
/** Page sizes are multiples of this. */
const PAGE_STEP = 12

/**
 * How many cases go on each page of an ungrouped set of `count` cases: all on
 * one up to the limit, and beyond it the fewest pages that fit, each holding an
 * equal share rounded up to a multiple of 12, with what's left on the last.
 */
export function pageSizes (count: number): number[] {
  if (count <= PAGE_LIMIT) return [count]
  const size = Math.ceil(count / Math.ceil(count / PAGE_LIMIT) / PAGE_STEP) * PAGE_STEP
  return Array.from({ length: Math.ceil(count / size) }, (_, i) => Math.min(size, count - i * size))
}

/** The page number a `?page=` value asks for (1 when there's none), or undefined if it isn't one. */
export function parsePage (value: string | null): number | undefined {
  if (value === null) return 1
  return /^[1-9]\d*$/.test(value) ? Number(value) : undefined
}
