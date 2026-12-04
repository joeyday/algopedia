// Color naming with the c3 model (Heer & Stone 2012), as the #48 research's
// evaluator does it: CIELAB D65 bins of 5, smoothed with a Gaussian (σ = 5)
// over the 27 neighboring bins.

import { C3_BASIC, C3_BINS, C3_TERMS } from './c3-data'
import type { Vec3 } from './color'

export type BasicName = typeof C3_BASIC[number]
interface Bin { probs: Float64Array, top: Array<[number, number]> }

let bins: Map<number, Bin> | undefined
const keyOf = (L: number, a: number, b: number): number => ((L + 50) * 200 + (a + 50)) * 200 + (b + 50)

function table (): Map<number, Bin> {
  if (bins !== undefined) return bins
  const raw = atob(C3_BINS)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  const at = (i: number): number => bytes[i] ?? 0
  const i8 = (i: number): number => (at(i) << 24) >> 24
  const u16 = (i: number): number => ((at(i) << 8) | at(i + 1)) / 65535
  const map = new Map<number, Bin>()
  let i = 0
  while (i < bytes.length) {
    const key = keyOf(i8(i), i8(i + 1), i8(i + 2))
    i += 3
    const probs = new Float64Array(2 * C3_BASIC.length)
    for (let n = at(i++); n > 0; n--, i += 3) probs[at(i)] = u16(i + 1)
    const top: Array<[number, number]> = []
    for (let n = at(i++); n > 0; n--, i += 3) top.push([at(i), u16(i + 1)])
    map.set(key, { probs, top })
  }
  bins = map
  return map
}

function smoothed<T> (lab: Vec3, init: () => T, addBin: (acc: T, bin: Bin, w: number) => void): { acc: T, total: number } {
  const t = table()
  const rb = lab.map((v) => Math.round(v / 5))
  const acc = init()
  let total = 0
  for (let dl = -1; dl <= 1; dl++) {
    for (let da = -1; da <= 1; da++) {
      for (let db = -1; db <= 1; db++) {
        const L = (rb[0] ?? 0) + dl; const a = (rb[1] ?? 0) + da; const b = (rb[2] ?? 0) + db
        const bin = t.get(keyOf(L, a, b))
        if (bin === undefined) continue
        const w = Math.exp(-((5 * L - lab[0]) ** 2 + (5 * a - lab[1]) ** 2 + (5 * b - lab[2]) ** 2) / 50)
        addBin(acc, bin, w)
        total += w
      }
    }
  }
  return { acc, total }
}

/** P(family) and P(exact basic term) for a basic color name, from a CIELAB (D65) color. */
export function nameProbability (lab: Vec3, name: BasicName): { family: number, term: number } {
  const fi = C3_BASIC.indexOf(name)
  const { acc, total } = smoothed(lab, () => ({ family: 0, term: 0 }), (acc, bin, w) => {
    acc.family += w * (bin.probs[fi] ?? 0)
    acc.term += w * (bin.probs[C3_BASIC.length + fi] ?? 0)
  })
  return total === 0 ? { family: 0, term: 0 } : { family: acc.family / total, term: acc.term / total }
}

/** The most likely basic family and the most likely terms (from each bin's top three). */
export function describeName (lab: Vec3): { family: BasicName, familyP: number, terms: Array<[string, number]> } {
  const { acc, total } = smoothed(lab, () => ({ fam: new Float64Array(C3_BASIC.length), terms: new Map<number, number>() }), (acc, bin, w) => {
    for (let k = 0; k < C3_BASIC.length; k++) acc.fam[k] = (acc.fam[k] ?? 0) + w * (bin.probs[k] ?? 0)
    for (const [term, p] of bin.top) acc.terms.set(term, (acc.terms.get(term) ?? 0) + w * p)
  })
  let best = 0
  acc.fam.forEach((p, k) => { if (p > (acc.fam[best] ?? 0)) best = k })
  const div = total === 0 ? 1 : total
  const terms = [...acc.terms].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([t, p]): [string, number] => [C3_TERMS[t] ?? '?', p / div])
  return { family: C3_BASIC[best] ?? 'grey', familyP: (acc.fam[best] ?? 0) / div, terms }
}
