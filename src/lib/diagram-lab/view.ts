// Page-wide viewing conditions: simulated color vision, grayscale and the
// diagram adjustments, applied to every color a diagram draws.
import { clamp01, parseColor, toHex, type Vec3 } from '../diagram-engine/color'
import { simulateSrgb, type Condition } from '../diagram-engine/cvd'
import type { DiagramOptions } from '../diagram-engine/options'

export interface Viewing {
  condition: Condition
  severity: number
  showAll: boolean
  grayscale: boolean
  blur: boolean
  blurRadius: number
  /** 0 for the screen's own pixel ratio. */
  ratio: number
  /** Device px per simulated px when a pixel ratio is simulated. */
  enlarge: number
  magnifier: boolean
  zoom: number
}

export const DEFAULT_VIEWING: Viewing = {
  condition: 'normal', severity: 0.6, showAll: false, grayscale: false, blur: false, blurRadius: 1, ratio: 0, enlarge: 3, magnifier: false, zoom: 4
}

// CSS filter functions, as the Filter Effects spec defines them on sRGB values.
function hueRotate (rgb: Vec3, deg: number): Vec3 {
  const a = deg * Math.PI / 180
  const c = Math.cos(a); const s = Math.sin(a)
  const m = [
    [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928],
    [0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283],
    [0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072]
  ]
  return m.map((row) => (row[0] ?? 0) * rgb[0] + (row[1] ?? 0) * rgb[1] + (row[2] ?? 0) * rgb[2]) as Vec3
}
const grayOf = (rgb: Vec3): Vec3 => { const y = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]; return [y, y, y] }

/** Whether drawing under these conditions changes colors (and so takes over the adjustments). */
export const transforms = (v: Viewing): boolean => v.condition !== 'normal' || v.grayscale

/**
 * A color transform for one design under the viewing conditions, or undefined
 * for none. When it exists it also applies the design's adjustments, so they
 * come before the simulated vision, as they would on a real screen.
 */
export function colorTransform (v: Viewing, adjust: DiagramOptions['adjust'], condition: Condition = v.condition): ((css: string) => string) | undefined {
  if (condition === 'normal' && !v.grayscale) return undefined
  const memo = new Map<string, string>()
  return (css) => {
    const hit = memo.get(css)
    if (hit !== undefined) return hit
    const c = parseColor(css)
    if (c === undefined) return css
    let rgb = c.rgb.map(clamp01) as Vec3
    rgb = rgb.map((x) => x * adjust.brightness / 100) as Vec3
    rgb = rgb.map((x) => (x - 0.5) * adjust.contrast / 100 + 0.5) as Vec3
    if (adjust.hue !== 0) rgb = hueRotate(rgb, adjust.hue)
    rgb = rgb.map(clamp01) as Vec3
    if (condition !== 'normal') rgb = simulateSrgb(rgb, condition, v.severity)
    if (v.grayscale) rgb = grayOf(rgb)
    const out = toHex({ rgb, a: c.a })
    memo.set(css, out)
    return out
  }
}
