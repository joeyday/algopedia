/**
 * `xs[i]` for an index the logic guarantees is in range. The types can't see
 * that guarantee, so this checks it, and throws rather than return undefined.
 */
export function at<T> (xs: readonly T[], i: number): T {
  const x = xs[i]
  if (x === undefined) throw new RangeError(`Index ${i} is out of range (length ${xs.length}).`)
  return x
}
