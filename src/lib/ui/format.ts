export function formatTime (d: Date): string {
  return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
}

export function sizeDelta (size: number, prev: number | null | undefined): string {
  const d = size - (prev ?? 0)
  return d > 0 ? `+${d}` : String(d)
}

/** A chance as a reduced fraction, e.g. 4 of 288 → "1/72". */
export function fraction (part: number, whole: number): string {
  const gcd = (a: number, b: number): number => (b !== 0 ? gcd(b, a % b) : a)
  const d = gcd(part, whole)
  const g = d !== 0 ? d : 1 // 0 of 0
  return `${part / g}/${whole / g}`
}

/** Text made safe to put inside HTML, for copy entries marked HTML that take community text. */
export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
