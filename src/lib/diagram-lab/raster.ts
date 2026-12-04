// Drawing diagrams into pixels in the browser: simulated pixel ratios, the
// magnifier, and the rendering checks (C8 and C9) measured from the pixels.
import { linOf, linToOklab, luminance, toLin, wcagRatio, type Vec3 } from '../diagram-engine/color'
import { tok, type DiagramOptions } from '../diagram-engine/options'
import { render, type DiagramCase, type DrawnTile, type RenderResult } from '../diagram-engine/render'
import type { Measured } from '../diagram-engine/stats'

const cache = new Map<string, Promise<HTMLImageElement>>()

/** The SVG as an image, decoded (cached by its source). */
export function svgImage (svg: string): Promise<HTMLImageElement> {
  let p = cache.get(svg)
  if (p === undefined) {
    p = new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error('The diagram could not be drawn as an image.'))
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    })
    cache.set(svg, p)
    if (cache.size > 600) { const first = cache.keys().next().value; if (first !== undefined) cache.delete(first) }
  }
  return p
}

/** Draw an SVG of `size` CSS px at a pixel ratio onto a canvas, over a background. */
export async function rasterize (svg: string, size: number, ratio: number, background: string, filter = '', canvas = document.createElement('canvas')): Promise<HTMLCanvasElement> {
  const img = await svgImage(svg)
  const px = Math.max(1, Math.round(size * ratio))
  if (canvas.width !== px) canvas.width = px
  if (canvas.height !== px) canvas.height = px
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (ctx === null) return canvas
  ctx.filter = 'none'
  ctx.fillStyle = background
  ctx.fillRect(0, 0, px, px)
  ctx.filter = filter === '' ? 'none' : filter
  ctx.drawImage(img, 0, 0, px, px)
  ctx.filter = 'none'
  return canvas
}

// ---- Measurements (after the research's mockups/measure.py) ----

const pixelLin = (d: Uint8ClampedArray, i: number): Vec3 => [toLin((d[i] ?? 0) / 255), toLin((d[i + 1] ?? 0) / 255), toLin((d[i + 2] ?? 0) / 255)]

interface Sheet { data: Uint8ClampedArray, w: number, h: number, ratio: number, r: RenderResult }

async function sheet (kase: DiagramCase, o: DiagramOptions, size: number, ratio: number): Promise<Sheet> {
  const opts = { ...o, size }
  const r = render(kase, opts, { inlineFilter: false })
  const bg = o.background === 'page' ? o.surfaces[o.theme].page : o.surfaces[o.theme].card
  const c = await rasterize(r.svg, size, ratio, bg)
  const ctx = c.getContext('2d', { willReadFrequently: true })
  const data = ctx?.getImageData(0, 0, c.width, c.height).data ?? new Uint8ClampedArray()
  return { data, w: c.width, h: c.height, ratio, r }
}

const dev = (s: Sheet, u: number, v: number): [number, number] => [(u - s.r.viewBox[0]) * s.r.scale * s.ratio, (v - s.r.viewBox[1]) * s.r.scale * s.ratio]

function solid (s: Sheet, t: DrawnTile): { area: number, depth: number, horizontal: boolean } {
  const fill = linToOklab(linOf(t.fill))
  const pts = t.final.map(([u, v]) => dev(s, u, v))
  const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1])
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 1); const x1 = Math.min(s.w, Math.ceil(Math.max(...xs)) + 1)
  const y0 = Math.max(0, Math.floor(Math.min(...ys)) - 1); const y1 = Math.min(s.h, Math.ceil(Math.max(...ys)) + 1)
  const near = (x: number, y: number): boolean => {
    const ok = linToOklab(pixelLin(s.data, (y * s.w + x) * 4))
    return Math.hypot(ok[0] - fill[0], ok[1] - fill[1], ok[2] - fill[2]) < 0.03
  }
  let area = 0
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (near(x, y)) area++
  const cx = Math.floor(xs.reduce((a, b) => a + b, 0) / xs.length); const cy = Math.floor(ys.reduce((a, b) => a + b, 0) / ys.length)
  const horizontal = t.region === 'F' || t.region === 'B'
  let depth = 0
  if (horizontal) { for (let y = y0; y < y1; y++) if (near(cx, y)) depth++ } else { for (let x = x0; x < x1; x++) if (near(x, cy)) depth++ }
  return { area: area / s.ratio ** 2, depth: depth / s.ratio, horizontal }
}

/** Strongest WCAG contrast between any pixel on a horizontal line and a color. */
function peak (s: Sheet, ua: number, ub: number, v: number, fillY: number): number {
  const [xa, y] = dev(s, ua, v); const [xb] = dev(s, ub, v)
  const row = Math.min(s.h - 1, Math.max(0, Math.floor(y)))
  let best = 1
  for (let x = Math.max(0, Math.floor(xa)); x < Math.min(s.w, Math.ceil(xb)); x++) best = Math.max(best, wcagRatio(luminance(pixelLin(s.data, (row * s.w + x) * 4)), fillY))
  return best
}

/** The separator's nominal color between two same-colored stickers, or null when there is none. */
function nominalSeparator (o: DiagramOptions): string | null {
  if (o.sep === 'stroke') return tok(o.stroke.color, o.theme)
  if (o.sep === 'join') return null
  if (o.sep === 'butt' || o.sep === 'merge' || o.sep === 'hairline') return null
  if (o.plate !== null) return tok(o.plate.color, o.theme)
  return o.background === 'page' ? o.surfaces[o.theme].page : o.surfaces[o.theme].card
}

/**
 * C8 and C9, measured on a T-perm (whose U face is all yellow and whose B and F
 * strips start with two same-colored stickers). C8 takes the worst of 64, 96,
 * 120 and 180 px at pixel ratios 1 and 2 (and `extraRatio`, when simulated);
 * C9 is at 64 px and 1×.
 */
export async function measure (tperm: DiagramCase, o: DiagramOptions, extraRatio = 0): Promise<Measured & { detail: string[] }> {
  const ratios = [1, 2, ...(extraRatio > 0 && extraRatio !== 1 && extraRatio !== 2 ? [extraRatio] : [])]
  const nominal = nominalSeparator(o)
  const seamy = o.sep === 'butt' || o.sep === 'merge' || o.sep === 'hairline'
  let separatorRatio: number | null = null
  let seam: number | null = null
  const detail: string[] = []
  for (const size of [64, 96, 120, 180]) {
    for (const ratio of ratios) {
      const s = await sheet(tperm, o, size, ratio)
      const tile = (key: string): DrawnTile | undefined => s.r.tiles.find((t) => t.key === key)
      const off = s.r.strip.offset; const dep = s.r.strip.depth
      const profiles: Array<[string, number, number, string]> = [['U x=1', 1, 1.5, 'U0,1'], ['U x=2', 2, 1.5, 'U1,1'], ['B strip', 1, -(off + dep / 2), 'B0'], ['F strip', 1, 3 + off + dep / 2, 'F0']]
      for (const [name, ux, vy, key] of profiles) {
        const t = tile(key)
        if (t === undefined || t.hidden) continue
        const fillY = luminance(linOf(t.fill))
        const p = peak(s, ux - 0.45, ux + 0.45, vy, fillY)
        if (nominal !== null) {
          const n = wcagRatio(luminance(linOf(nominal)), fillY)
          const frac = n > 1.0001 ? Math.min(1, p / n) : 1
          if (separatorRatio === null || frac < separatorRatio) separatorRatio = frac
          detail.push(`${size}px ${ratio}× ${name}: ${p.toFixed(2)}:1 of ${n.toFixed(2)}:1`)
        } else if (seamy) {
          if (seam === null || p > seam) seam = p
          detail.push(`${size}px ${ratio}× ${name}: seam ${p.toFixed(2)}:1`)
        }
      }
    }
  }
  const s64 = await sheet(tperm, o, 64, 1)
  const strips = s64.r.tiles.filter((t) => t.region !== 'U' && !t.hidden).map((t) => solid(s64, t))
  const median = (xs: number[]): number => { const a = [...xs].sort((x, y) => x - y); return a.length === 0 ? 0 : ((a[Math.floor((a.length - 1) / 2)] ?? 0) + (a[Math.ceil((a.length - 1) / 2)] ?? 0)) / 2 }
  const center = s64.r.tiles.find((t) => t.key === 'U1,1')
  return {
    separatorRatio,
    seam,
    stripDepth: median(strips.map((x) => x.depth)),
    stripArea: strips.length === 0 ? 0 : strips.reduce((a, x) => a + x.area, 0) / strips.length,
    topArea: center !== undefined ? solid(s64, center).area : 0,
    detail
  }
}
