export function formatTime(d: Date): string {
  return d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

export function sizeDelta(size: number, prev: number | null | undefined): string {
  const d = size - (prev ?? 0);
  return d > 0 ? `+${d}` : String(d);
}

/** A chance as a reduced fraction, e.g. 4 of 288 → "1/72". */
export function fraction(part: number, whole: number): string {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(part, whole) || 1;
  return `${part / g}/${whole / g}`;
}
