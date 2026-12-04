// Color parsing and conversion for the diagram engine and the diagram lab.
// No DOM: plain math on the CSS forms the engine writes (hex, oklch() and
// color(display-p3 …)). OKLab uses Björn Ottosson's matrices; sRGB and Display P3
// share the sRGB transfer curve.

import { at } from '../at'

export type Vec3 = [number, number, number]
export interface Rgba { rgb: Vec3, a: number }

export const mul3 = (m: readonly Vec3[], v: Vec3): Vec3 => {
  const [r0, r1, r2] = m as [Vec3, Vec3, Vec3]
  return [
    r0[0] * v[0] + r0[1] * v[1] + r0[2] * v[2],
    r1[0] * v[0] + r1[1] * v[1] + r1[2] * v[2],
    r2[0] * v[0] + r2[1] * v[1] + r2[2] * v[2]
  ]
}
function matmul (a: readonly Vec3[], b: readonly Vec3[]): Vec3[] {
  const [b0, b1, b2] = b as [Vec3, Vec3, Vec3]
  return a.map((row) => [0, 1, 2].map((j) => row[0] * at(b0, j) + row[1] * at(b1, j) + row[2] * at(b2, j)) as Vec3)
}

export const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))
export const toLin = (c: number): number => (Math.abs(c) <= 0.04045 ? c / 12.92 : Math.sign(c) * Math.pow((Math.abs(c) + 0.055) / 1.055, 2.4))
export const toGam = (c: number): number => (Math.abs(c) <= 0.0031308 ? 12.92 * c : Math.sign(c) * (1.055 * Math.pow(Math.abs(c), 1 / 2.4) - 0.055))

export function linToOklab ([r, g, b]: Vec3): Vec3 {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  ]
}
export function oklabToLin ([L, a, b]: Vec3): Vec3 {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ]
}
export const oklchToOklab = ([L, C, h]: Vec3): Vec3 => [L, C * Math.cos(h * Math.PI / 180), C * Math.sin(h * Math.PI / 180)]
export function oklabToOklch ([L, a, b]: Vec3): Vec3 {
  const h = Math.atan2(b, a) * 180 / Math.PI
  return [L, Math.hypot(a, b), h < 0 ? h + 360 : h]
}
export const oklchToLin = (lch: Vec3): Vec3 => oklabToLin(oklchToOklab(lch))
export const linToOklch = (lin: Vec3): Vec3 => oklabToOklch(linToOklab(lin))

// Linear sRGB <-> XYZ (D65) <-> linear Display P3.
export const SRGB_TO_XYZ: Vec3[] = [[0.4123907993, 0.3575843394, 0.1804807884], [0.2126390059, 0.7151686788, 0.0721923054], [0.0193308187, 0.1191947798, 0.9505321522]]
export const XYZ_TO_SRGB: Vec3[] = [[3.2409699419, -1.5373831776, -0.4986107603], [-0.9692436363, 1.8759675015, 0.0415550574], [0.0556300797, -0.2039769589, 1.0569715142]]
const P3_TO_XYZ: Vec3[] = [[0.4865709486, 0.2656676932, 0.1982172852], [0.2289745641, 0.6917385218, 0.0792869141], [0.0, 0.0451133819, 1.0439443689]]
const XYZ_TO_P3: Vec3[] = [[2.4934969119, -0.9313836179, -0.4027107845], [-0.8294889696, 1.7626640603, 0.0236246858], [0.0358458302, -0.0761723893, 0.9568845240]]
export const P3LIN_TO_SRGBLIN = matmul(XYZ_TO_SRGB, P3_TO_XYZ)
export const SRGBLIN_TO_P3LIN = matmul(XYZ_TO_P3, SRGB_TO_XYZ)

/** WCAG 2.x relative luminance of linear sRGB. */
export const luminance = (lin: Vec3): number => 0.2126390059 * lin[0] + 0.7151686788 * lin[1] + 0.0721923054 * lin[2]

export function inGamut (lin: Vec3, gamut: 'srgb' | 'p3' = 'srgb', eps = 1e-6): boolean {
  const v = gamut === 'srgb' ? lin : mul3(SRGBLIN_TO_P3LIN, lin)
  return v.every((x) => x >= -eps && x <= 1 + eps)
}
/** The most chroma OKLCH (L, h) can have inside a gamut (bisection). */
export function maxChroma (L: number, h: number, gamut: 'srgb' | 'p3' = 'srgb'): number {
  let lo = 0; let hi = 0.5
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (inGamut(oklchToLin([L, mid, h]), gamut)) lo = mid; else hi = mid
  }
  return lo
}

// ---- Parsing ----

const NAMED: Record<string, Rgba> = {
  transparent: { rgb: [0, 0, 0], a: 0 },
  none: { rgb: [0, 0, 0], a: 0 },
  black: { rgb: [0, 0, 0], a: 1 },
  white: { rgb: [1, 1, 1], a: 1 }
}

const num = (s: string, percentOf = 1): number => (s.endsWith('%') ? Number(s.slice(0, -1)) / 100 * percentOf : Number(s))

/**
 * A CSS color in one of the forms the lab writes, as gamma-encoded sRGB (channels
 * may fall outside 0–1 for wide-gamut colors). Undefined when it can't be read.
 */
export function parseColor (css: string): Rgba | undefined {
  const s = css.trim().toLowerCase()
  const named = NAMED[s]
  if (named !== undefined) return named
  const hex = /^#([0-9a-f]{3,8})$/.exec(s)?.[1]
  if (hex !== undefined) {
    if (hex.length === 3 || hex.length === 4) {
      const v = [...hex].map((c) => parseInt(c + c, 16) / 255)
      return { rgb: [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0], a: v[3] ?? 1 }
    }
    if (hex.length === 6 || hex.length === 8) {
      const v = [0, 2, 4, 6].map((i) => (i < hex.length ? parseInt(hex.slice(i, i + 2), 16) / 255 : 1))
      return { rgb: [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0], a: v[3] ?? 1 }
    }
    return undefined
  }
  const fn = /^([a-z-]+)\(\s*([^)]*)\)$/.exec(s)
  if (fn === null) return undefined
  const [, name = '', body = ''] = fn
  const [main = '', alphaPart] = body.split('/')
  const parts = main.trim().split(/[\s,]+/).filter((p) => p !== '')
  const alpha = alphaPart !== undefined ? clamp01(num(alphaPart.trim())) : 1
  if (name === 'oklch' && parts.length === 3) {
    const [L, C, h] = parts as [string, string, string]
    const lch: Vec3 = [num(L), num(C, 0.4), h === 'none' ? 0 : Number(h.replace('deg', ''))]
    if (lch.some((x) => !Number.isFinite(x))) return undefined
    return { rgb: oklchToLin(lch).map(toGam) as Vec3, a: alpha }
  }
  if (name === 'color' && parts.length === 4 && (parts[0] === 'display-p3' || parts[0] === 'srgb')) {
    const v = parts.slice(1).map((p) => num(p)) as Vec3
    if (v.some((x) => !Number.isFinite(x))) return undefined
    if (parts[0] === 'srgb') return { rgb: v, a: alpha }
    return { rgb: mul3(P3LIN_TO_SRGBLIN, v.map(toLin) as Vec3).map(toGam) as Vec3, a: alpha }
  }
  if ((name === 'rgb' || name === 'rgba') && parts.length >= 3) {
    const v = parts.slice(0, 3).map((p) => num(p, 255) / 255) as Vec3
    const a = parts[3] !== undefined ? clamp01(num(parts[3])) : alpha
    if (v.some((x) => !Number.isFinite(x))) return undefined
    return { rgb: v, a }
  }
  return undefined
}

/** Linear sRGB of a CSS color, unclamped. Throws if it can't be read. */
export function linOf (css: string): Vec3 {
  const c = parseColor(css)
  if (c === undefined) throw new Error(`Can't read the color ${css}`)
  return c.rgb.map(toLin) as Vec3
}

const hex2 = (x: number): string => Math.round(clamp01(x) * 255).toString(16).padStart(2, '0')
/** #rrggbb (or #rrggbbaa when translucent), clamped to sRGB. */
export function toHex ({ rgb, a }: Rgba): string {
  return '#' + rgb.map(hex2).join('') + (a < 1 ? hex2(a) : '')
}
export const linToHex = (lin: Vec3): string => toHex({ rgb: lin.map(toGam) as Vec3, a: 1 })

/** A short oklch() string for linear sRGB. */
export function oklchString (lin: Vec3, alpha = 1): string {
  const [L, C, h] = linToOklch(lin)
  const a = alpha < 1 ? ` / ${Math.round(alpha * 1000) / 1000}` : ''
  if (C < 0.0005) return `oklch(${(L * 100).toFixed(1)}% 0 0${a})`
  return `oklch(${(L * 100).toFixed(1)}% ${C.toFixed(3)} ${h.toFixed(1)}${a})`
}

/**
 * The same color with its chroma raised from the sRGB gamut to Display P3,
 * keeping OKLCH lightness and hue: the chroma keeps its fraction of the most
 * each gamut allows. Returned as color(display-p3 …).
 */
export function p3Raise (css: string): string {
  const c = parseColor(css)
  if (c === undefined) return css
  const [L, C, h] = linToOklch(c.rgb.map(toLin) as Vec3)
  if (C < 0.002) return css
  const srgbMax = maxChroma(L, h, 'srgb')
  const p3Max = maxChroma(L, h, 'p3')
  const raised = srgbMax > 1e-6 ? Math.min(p3Max, C * p3Max / srgbMax) : C
  const p3 = mul3(SRGBLIN_TO_P3LIN, oklchToLin([L, raised, h])).map((v) => clamp01(toGam(clamp01(v))))
  const f = (v: number): string => String(Math.round(v * 10000) / 10000)
  return `color(display-p3 ${p3.map(f).join(' ')}${c.a < 1 ? ` / ${c.a}` : ''})`
}

/** Mix two CSS colors in linear light (t = 0 gives a, 1 gives b); returns hex. */
export function mixColors (a: string, b: string, t: number): string {
  const ca = parseColor(a); const cb = parseColor(b)
  if (ca === undefined || cb === undefined) return a
  const la = ca.rgb.map(toLin); const lb = cb.rgb.map(toLin)
  const lin = la.map((v, i) => v * (1 - t) + (lb[i] ?? 0) * t) as Vec3
  return toHex({ rgb: lin.map(toGam) as Vec3, a: ca.a * (1 - t) + cb.a * t })
}

/** CIELAB with a D65 white, as c3 and the research's evaluator use. */
export function linToLabD65 (rgb: Vec3): Vec3 {
  const [X, Y, Z] = mul3(SRGB_TO_XYZ, rgb)
  const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
  const fx = f(X / 0.950470); const fy = f(Y); const fz = f(Z / 1.088830)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

/** WCAG 2.x contrast ratio of two relative luminances. */
export const wcagRatio = (y1: number, y2: number): number => (Math.max(y1, y2) + 0.05) / (Math.min(y1, y2) + 0.05)

/** The 8-bit sRGB color a CSS color ships as, in linear light (clamped to the gamut). */
export function shippedLin (css: string): Vec3 {
  const c = parseColor(css)
  if (c === undefined) throw new Error(`Can't read the color ${css}`)
  return c.rgb.map((v) => toLin(Math.round(clamp01(v) * 255) / 255)) as Vec3
}
