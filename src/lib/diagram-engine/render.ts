// The new case-diagram renderer. No DOM: it takes a case's stickers and a full
// set of options and returns an SVG string, so it runs in the browser and on
// the server. It began as the #48 research's mockup renderer
// (.scratch/diagram-research/mockups/render.mjs) and draws every mockup row
// the same way; its Today preset draws what renderDiagram() in
// src/lib/analyzer/diagram.ts draws.

import type { StickerColor, StickerKey } from '../analyzer/diagram'
import { mixColors, p3Raise } from './color'
import { tok, type DiagramOptions, type Face, type Plate, type Separator, type SetId, type Stroke, type Theme } from './options'

/** K: the approximate sticker pitch of the three-quarter view, which scales unit-valued options there. */
export const K = 24

export type View = 'full' | 'last-layer'
export interface DiagramCase {
  stickers: readonly StickerKey[]
  view: View
  /** The alg set the case is drawn for, for per-set options; null for none. */
  set: SetId | null
  label: string
}

export interface RenderContext {
  /** Applied to every color drawn, e.g. a simulated color vision deficiency. */
  transform?: (css: string) => string
  /** Put the brightness, contrast and hue adjustments on the svg as a CSS filter (default true). */
  inlineFilter?: boolean
}

type Point = readonly [number, number]
export interface Tile {
  region: 'U' | Face
  /** Plan view: U{x},{y} or a strip side and position, e.g. F0. Three-quarter view: {face}{row},{col}. */
  key: string
  /** The sticker it draws, e.g. U0,0 or F0,2. */
  sticker: string
  color: StickerColor
  poly: Point[]
  nbr: number[]
}
export interface DrawnTile extends Tile { fill: string, final: Point[], hidden: boolean }

export interface RenderResult {
  svg: string
  viewBox: [number, number, number, number]
  /** CSS px per view-box unit. */
  scale: number
  tiles: DrawnTile[]
  strip: { offset: number, depth: number }
  /** The gap between stickers, in view-box units (0 when butted). */
  gap: number
  cssFilter: string
}

// ---- Geometry ----

const fmt = (n: number): string => String(Math.round(n * 10000) / 10000)
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]]
const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]]
const mul = (a: Point, s: number): Point => [a[0] * s, a[1] * s]
const len = (a: Point): number => Math.hypot(a[0], a[1])
const unit = (a: Point): Point => mul(a, 1 / len(a))
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1]
const cross = (a: Point, b: Point): number => a[0] * b[1] - a[1] * b[0]
const pt = (xs: readonly Point[], i: number): Point => xs[((i % xs.length) + xs.length) % xs.length] ?? [0, 0]

function signedArea (pts: readonly Point[]): number {
  let s = 0
  for (let i = 0; i < pts.length; i++) { const p = pt(pts, i); const q = pt(pts, i + 1); s += p[0] * q[1] - q[0] * p[1] }
  return s / 2
}

/** Move each edge of a convex polygon inward by deltas[i] (negative moves it outward). */
export function inset (pts: readonly Point[], deltas: readonly number[]): Point[] {
  const n = pts.length
  const sg = signedArea(pts) > 0 ? 1 : -1
  const lines = pts.map((p, i) => {
    const e = unit(sub(pt(pts, i + 1), p))
    const nrm = mul([-e[1], e[0]], sg)
    return { p: add(p, mul(nrm, deltas[i] ?? 0)), e }
  })
  return pts.map((_, i) => {
    const a = lines[(i - 1 + n) % n]
    const b = lines[i]
    if (a === undefined || b === undefined) return [0, 0]
    const den = cross(a.e, b.e)
    if (Math.abs(den) < 1e-12) return b.p
    const t = cross(sub(b.p, a.p), b.e) / den
    return add(a.p, mul(a.e, t))
  })
}

/** Path for a convex polygon with a corner radius per vertex; squircle corners use smoothed cubic curves. */
export function roundedPath (pts: readonly Point[], radii: readonly number[], squircle = false): string {
  let d = ''
  for (let i = 0; i < pts.length; i++) {
    const p0 = pt(pts, i - 1); const p1 = pt(pts, i); const p2 = pt(pts, i + 1)
    const r = radii[i] ?? 0
    const cmd = i === 0 ? 'M' : 'L'
    if (r <= 1e-9) { d += `${cmd}${fmt(p1[0])} ${fmt(p1[1])}`; continue }
    const v1 = unit(sub(p0, p1)); const v2 = unit(sub(p2, p1))
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(v1, v2))))
    const maxT = Math.min(len(sub(p0, p1)), len(sub(p2, p1))) / 2
    if (squircle) {
      // A continuous-curvature corner: the curve starts further out and hugs the corner.
      const t = Math.min(maxT, 1.6 * r / Math.tan(ang / 2))
      const a = add(p1, mul(v1, t)); const b = add(p1, mul(v2, t))
      const c1 = add(p1, mul(v1, t * 0.18)); const c2 = add(p1, mul(v2, t * 0.18))
      d += `${cmd}${fmt(a[0])} ${fmt(a[1])}C${fmt(c1[0])} ${fmt(c1[1])} ${fmt(c2[0])} ${fmt(c2[1])} ${fmt(b[0])} ${fmt(b[1])}`
      continue
    }
    let t = r / Math.tan(ang / 2)
    let rr = r
    if (t > maxT) { t = maxT; rr = t * Math.tan(ang / 2) }
    const a = add(p1, mul(v1, t)); const b = add(p1, mul(v2, t))
    const sweep = cross(sub(p1, p0), sub(p2, p1)) > 0 ? 1 : 0
    d += `${cmd}${fmt(a[0])} ${fmt(a[1])}A${fmt(rr)} ${fmt(rr)} 0 0 ${sweep} ${fmt(b[0])} ${fmt(b[1])}`
  }
  return d + 'Z'
}

const polyPoints = (poly: readonly Point[]): string => poly.map((q) => `${fmt(q[0])},${fmt(q[1])}`).join(' ')

/**
 * An unterminated element for a tile. In `auto`, axis-aligned tiles with one
 * radius become <rect rx> as in diagram.ts (browsers antialias rounded rects
 * on a different path from general paths), unrounded ones <polygon>, the rest <path>.
 */
function shapeOf (poly: readonly Point[], radii: readonly number[], element: DiagramOptions['element'], squircle: boolean): string {
  const xs = poly.map((q) => q[0]); const ys = poly.map((q) => q[1])
  const axis = poly.length === 4 && poly.every((q, i) => {
    const n = pt(poly, i + 1)
    return Math.abs(q[0] - n[0]) < 1e-9 || Math.abs(q[1] - n[1]) < 1e-9
  })
  const r0 = radii[0] ?? 0
  if (element !== 'path' && !squircle && axis && radii.every((r) => Math.abs(r - r0) < 1e-12)) {
    const x = Math.min(...xs); const y = Math.min(...ys)
    const w = Math.max(...xs) - x; const h = Math.max(...ys) - y
    const r = Math.min(r0, w / 2, h / 2)
    return `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}"${r > 0 ? ` rx="${fmt(r)}"` : ''}`
  }
  if (element === 'auto' && radii.every((r) => r <= 1e-12)) return `<polygon points="${polyPoints(poly)}"`
  return `<path d="${roundedPath(poly, radii, squircle)}"`
}

// ---- Tiles ----

/** Plan-view tiles: the U face's 3 × 3 plus one strip per side. Edges: 0 top (inner), 1, 2, 3. */
function planTiles (stickers: readonly StickerKey[], depth: number, offset: number, shape: DiagramOptions['strip']['shape'], taper: number): Tile[] {
  const top = new Map<string, StickerColor>()
  const strip: Record<'F' | 'R' | 'B' | 'L', Array<{ color: StickerColor, sticker: string } | undefined>> = { F: [], R: [], B: [], L: [] }
  for (const t of stickers) {
    if (t.face === 'U') top.set(`${t.col},${t.row}`, t.color)
    else if (t.face !== 'D' && t.row === 0) {
      const pos = { F: t.col, B: 2 - t.col, R: 2 - t.col, L: t.col }[t.face]
      strip[t.face][pos] = { color: t.color, sticker: `${t.face}0,${t.col}` }
    }
  }
  const tiles: Tile[] = []
  const nks: Array<Array<string | null>> = []
  const idx = new Map<string, number>()
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) {
      idx.set(`U${x},${y}`, tiles.length)
      tiles.push({ region: 'U', key: `U${x},${y}`, sticker: `U${y},${x}`, color: top.get(`${x},${y}`) ?? 'M', poly: [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]], nbr: [] })
      nks.push([`U${x},${y - 1}`, `U${x + 1},${y}`, `U${x},${y + 1}`, `U${x - 1},${y}`])
    }
  }
  const map = { F: (u: number, v: number): Point => [u, 3 + v], B: (u: number, v: number): Point => [u, -v], R: (u: number, v: number): Point => [3 + v, u], L: (u: number, v: number): Point => [-v, u] }
  const v0 = offset; const v1 = offset + depth
  for (const side of ['F', 'R', 'B', 'L'] as const) {
    for (let c = 0; c < 3; c++) {
      let q: Point[]
      if (shape === 'miter') {
        q = [[c === 0 ? -v0 : c, v0], [c === 2 ? 3 + v0 : c + 1, v0], [c === 2 ? 3 + v1 : c + 1, v1], [c === 0 ? -v1 : c, v1]]
      } else if (shape === 'persp') {
        const k = taper * depth
        const w = (3 - 2 * k) / 3
        q = [[c, v0], [c + 1, v0], [k + (c + 1) * w, v1], [k + c * w, v1]]
      } else {
        q = [[c, v0], [c + 1, v0], [c + 1, v1], [c, v1]]
      }
      const s = strip[side][c]
      idx.set(`${side}${c}`, tiles.length)
      tiles.push({ region: side, key: `${side}${c}`, sticker: s?.sticker ?? '', color: s?.color ?? 'M', poly: q.map(([u, v]) => map[side](u, v)), nbr: [] })
      nks.push([null, `${side}${c + 1}`, null, `${side}${c - 1}`])
    }
  }
  tiles.forEach((t, i) => { t.nbr = (nks[i] ?? []).map((k) => (k !== null ? idx.get(k) ?? -1 : -1)) })
  return tiles
}

const CUBE_FACES: Partial<Record<Face, readonly [Point, Point, Point, Point]>> = {
  U: [[85, 31], [157, 46], [108, 79], [29, 55]],
  F: [[29, 55], [108, 79], [108, 165], [37, 125]],
  R: [[108, 79], [157, 46], [151, 119], [108, 165]]
}
const HEX: Point[] = [[85, 31], [157, 46], [151, 119], [108, 165], [37, 125], [29, 55]]

function facePoint (quad: readonly [Point, Point, Point, Point], row: number, col: number): Point {
  const u = col / 3; const v = row / 3
  const [tl, tr, br, bl] = quad
  const w = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v] as const
  const blend = (a: 0 | 1): number => tl[a] * w[0] + tr[a] * w[1] + br[a] * w[2] + bl[a] * w[3]
  return [blend(0), blend(1)]
}

function fullTiles (stickers: readonly StickerKey[]): Tile[] {
  const tiles: Tile[] = []
  const nks: string[][] = []
  const idx = new Map<string, number>()
  for (const t of stickers) {
    const quad = CUBE_FACES[t.face]
    if (quad === undefined) continue
    const { row, col } = t
    idx.set(`${t.face}${row},${col}`, tiles.length)
    tiles.push({
      region: t.face,
      key: `${t.face}${row},${col}`,
      sticker: `${t.face}${row},${col}`,
      color: t.color,
      poly: ([[row, col], [row, col + 1], [row + 1, col + 1], [row + 1, col]] as const).map(([r, c]) => facePoint(quad, r, c)),
      nbr: []
    })
    nks.push([`${t.face}${row - 1},${col}`, `${t.face}${row},${col + 1}`, `${t.face}${row + 1},${col}`, `${t.face}${row},${col - 1}`])
  }
  tiles.forEach((t, i) => { t.nbr = (nks[i] ?? []).map((k) => idx.get(k) ?? -1) })
  return tiles
}

// Butted tiles meeting at a fractional pixel let the background bleed through
// (antialiasing conflation), so butted modes extend each tile under the next
// one drawn by UNDER units, and merged same-color pairs get a bridging filler.
const UNDER = 0.2

/** The px gap for a render size from the size masters: the largest master size not above it. */
export function masterGap (masters: ReadonlyArray<readonly [number, number]>, size: number): number {
  const sorted = [...masters].sort((a, b) => a[0] - b[0])
  let g = sorted[0]?.[1] ?? 1
  for (const [s, px] of sorted) if (s <= size) g = px
  return g
}

/** The CSS filter for the brightness, contrast and hue adjustments, or '' for none. */
export function adjustFilter (a: DiagramOptions['adjust']): string {
  const parts: string[] = []
  if (a.brightness !== 100) parts.push(`brightness(${a.brightness}%)`)
  if (a.contrast !== 100) parts.push(`contrast(${a.contrast}%)`)
  if (a.hue !== 0) parts.push(`hue-rotate(${a.hue}deg)`)
  return parts.join(' ')
}

const escapeAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

interface ViewParams { sep: Separator, gap: number, stroke: Stroke, radius: number, plate: Plate | null }

// ---- Render ----

export function render (kase: DiagramCase, o: DiagramOptions, ctx: RenderContext = {}): RenderResult {
  const theme: Theme = o.theme
  const size = o.size
  const full = kase.view === 'full'
  const per = kase.set !== null ? o.perSet[kase.set] ?? {} : {}
  const strip = { ...o.strip, depth: per.depth ?? o.strip.depth }
  const hideMasked = per.hideMasked === true
  const T = ctx.transform ?? ((c: string) => c)

  // Gaps in whole CSS px: solve for the scale with the fold gap's extra in px,
  // size = s × (3 + 2 × (offset + depth + margin)) + 2 × (fold px − gap px).
  let gap = o.gap
  let foldExtra = (o.foldGap - 1) * o.gap
  let fullGap: number | undefined
  if (o.gapMode !== 'units') {
    const G = o.gapMode === 'px' ? o.gapPx : masterGap(o.masters, size)
    const SG = G * o.foldGap
    const sc = (size - 2 * (SG - G)) / (3 + 2 * (strip.offset + strip.depth + o.margin))
    gap = G / sc
    foldExtra = (SG - G) / sc
    fullGap = G * 156 / size / K
  }
  const offset = strip.offset + foldExtra

  const plan: ViewParams = { sep: o.sep, gap, stroke: o.stroke, radius: o.radius, plate: o.plate }
  const f: ViewParams = full
    ? { sep: o.full.sep ?? o.sep, gap: o.full.gap ?? fullGap ?? gap, stroke: o.full.stroke ?? o.stroke, radius: o.full.radius ?? o.radius, plate: o.full.plate !== undefined ? o.full.plate : o.plate }
    : plan
  const scale = full ? K : 1
  const sep = f.sep
  const butted = sep === 'butt' || sep === 'hairline'
  const merging = sep === 'merge' || sep === 'join'

  const vb: [number, number, number, number] = full
    ? [18, 20, 150, 156]
    : [-(offset + strip.depth + o.margin), -(offset + strip.depth + o.margin), 3 + 2 * (offset + strip.depth + o.margin), 3 + 2 * (offset + strip.depth + o.margin)]
  const s = size / Math.max(vb[2], vb[3]) // CSS px per unit
  const snapc = (v: number, origin: number): number => (o.snap && !full ? origin + Math.round((v - origin) * s) / s : v)
  const snapPoly = (poly: Point[]): Point[] => poly.map(([x, y]) => [snapc(x, vb[0]), snapc(y, vb[1])])
  const sw = (w: number): string => o.nonScalingStroke ? `${fmt(w * scale * s)}" vector-effect="non-scaling-stroke` : fmt(w * scale)

  const sticker = (css: string): string => T(o.p3 ? p3Raise(css) : css)
  const mask = tok(o.mask, theme)
  const fillOf = (t: Tile): string => {
    let c = t.color === 'M' ? mask : o.palette[t.color]
    if (o.dimTop !== null && kase.set === 'PLL' && t.region === 'U' && !full) c = tok(o.dimTop, theme)
    if (o.highlight !== null && !o.highlight.keys.includes(t.sticker)) c = mixColors(c, mask, o.highlight.amount)
    return sticker(c)
  }

  const tiles = full ? fullTiles(kase.stickers) : planTiles(kase.stickers, strip.depth, offset, strip.shape, strip.taper)
  const parts: string[] = []
  const outerPoly = (pad: number, cover: 'all' | 'U' = 'all'): Point[] => {
    if (full) return inset(HEX, HEX.map(() => -pad))
    const e = cover === 'U' ? pad / scale : offset + strip.depth + pad / scale
    return [[-e, -e], [3 + e, -e], [3 + e, 3 + e], [-e, 3 + e]]
  }

  // Stage: a backdrop behind the plate.
  if (o.stage !== null) {
    const poly = snapPoly(outerPoly(((f.plate?.pad ?? 0) + o.stage.pad) * scale))
    parts.push(`<path d="${roundedPath(poly, poly.map(() => o.stage?.radius ?? 0).map((r) => r * scale))}" fill="${T(tok(o.stage.color, theme))}"/>`)
  }

  // Plate: the cube body.
  if (f.plate !== null) {
    const pl = f.plate
    const poly = snapPoly(outerPoly(pl.pad * scale, pl.cover))
    parts.push(`<path d="${roundedPath(poly, poly.map(() => pl.radius * scale))}" fill="${T(tok(pl.color, theme))}"/>`)
  }

  // Tiles.
  const isStrip = (t: Tile): boolean => !full && t.region !== 'U'
  const strokeOf = (t: Tile): Stroke | null => {
    if (isStrip(t) && strip.stroke !== null) return strip.stroke
    return sep === 'stroke' ? f.stroke : null
  }
  const stripGap = strip.gap ?? f.gap
  const radiusUnits = o.radiusScales ? f.radius * scale : o.radiusPx / s
  const out: DrawnTile[] = []
  tiles.forEach((t, i) => {
    const fill = fillOf(t)
    const hidden = isStrip(t) && hideMasked && t.color === 'M'
    const gg = isStrip(t) ? stripGap : (butted ? 0 : f.gap)
    const half = butted && !(isStrip(t) && strip.gap !== null) ? 0 : gg * scale / 2
    const merged: boolean[] = []
    const same: boolean[] = []
    const deltas = t.nbr.map((n, k) => {
      const other = tiles[n]
      if (n < 0 || other === undefined) return half
      same[k] = other.color === t.color
      if (merging && same[k] === true) { merged[k] = true; return 0 }
      if (butted) { merged[k] = true; return n > i ? -UNDER * scale : 0 }
      return half
    })
    let poly = inset(t.poly, deltas)
    if (!full) poly = snapPoly(poly)
    const r = sep === 'hairline' ? 0 : radiusUnits
    const radii = poly.map((_, k) => {
      const before = (k - 1 + poly.length) % poly.length
      if (merged[before] === true || merged[k] === true) return 0
      if (o.roundDiffOnly && (same[before] === true || same[k] === true)) return 0
      return r
    })
    out.push({ ...t, fill, final: poly, hidden })
    if (hidden) {
      if (strip.footprint > 0) parts.push(`${shapeOf(poly, radii, o.element, o.squircle)} fill="${T(mask)}" fill-opacity="${fmt(strip.footprint)}"/>`)
      return
    }
    const st = strokeOf(t)
    const strokeAttr = st !== null ? ` stroke="${T(tok(st.color, theme))}" stroke-width="${sw(st.w)}" stroke-linejoin="round"` : ''
    parts.push(`${shapeOf(poly, radii, o.element, o.squircle)} fill="${fill}"${strokeAttr}/>`)
  })

  // Bridges between merged same-color neighbors: a strip straddling the
  // shared edge, spanning the overlap of the two tiles' extents along it.
  // Join-but-divide then draws a thin divider along the same edge.
  if (merging) {
    const w = 0.2 * scale
    const dividers: string[] = []
    out.forEach((t, i) => {
      if (t.hidden) return
      t.nbr.forEach((n, k) => {
        const other = out[n]
        if (n <= i || other?.color !== t.color || other.hidden) return
        const a0 = pt(t.final, k); const a1 = pt(t.final, k + 1)
        const u = unit(sub(a1, a0))
        const proj = (q: Point): number => dot(sub(q, a0), u)
        const dist = (q: Point): number => Math.abs(cross(sub(q, a0), u))
        let lo = 0; let hi = len(sub(a1, a0))
        for (let m = 0; m < other.final.length; m++) {
          const b0 = pt(other.final, m); const b1 = pt(other.final, m + 1)
          if (dist(b0) < 1e-6 * scale + 1e-9 && dist(b1) < 1e-6 * scale + 1e-9) {
            lo = Math.max(lo, Math.min(proj(b0), proj(b1)))
            hi = Math.min(hi, Math.max(proj(b0), proj(b1)))
          }
        }
        if (hi <= lo) return
        const nrm: Point = [-u[1], u[0]]
        const p0 = add(a0, mul(u, lo)); const p1 = add(a0, mul(u, hi))
        const bridge = [add(p0, mul(nrm, w)), add(p1, mul(nrm, w)), add(p1, mul(nrm, -w)), add(p0, mul(nrm, -w))]
        parts.push(`<polygon points="${polyPoints(bridge)}" fill="${t.fill}"/>`)
        if (sep === 'join' && o.join.w > 0) {
          const dw = o.join.w * scale / 2
          const line = [add(p0, mul(nrm, dw)), add(p1, mul(nrm, dw)), add(p1, mul(nrm, -dw)), add(p0, mul(nrm, -dw))]
          const base = t.color === 'M' ? mask : o.palette[t.color]
          dividers.push(`<polygon points="${polyPoints(line)}" fill="${sticker(mixColors(base, '#000000', o.join.tint))}"/>`)
        }
      })
    })
    parts.push(...dividers)
  }

  // Hairlines between different colors, plus each face's outline.
  if (sep === 'hairline') {
    const h = o.hair
    const segs: string[] = []
    tiles.forEach((t, i) => {
      t.nbr.forEach((n, k) => {
        const other = tiles[n]
        if (n > i && other !== undefined && other.color !== t.color) {
          const a = pt(t.poly, k); const b = pt(t.poly, k + 1)
          segs.push(`M${fmt(a[0])} ${fmt(a[1])}L${fmt(b[0])} ${fmt(b[1])}`)
        }
      })
    })
    const faces = new Map<string, Tile[]>()
    for (const t of tiles) faces.set(t.region, [...faces.get(t.region) ?? [], t])
    for (const ts of faces.values()) {
      const first = ts[0]; const last = ts[2]
      if (first === undefined) continue
      let corners: readonly Point[]
      if (full) corners = CUBE_FACES[first.region] ?? []
      else if (first.region === 'U') corners = [[0, 0], [3, 0], [3, 3], [0, 3]]
      else if (last !== undefined) corners = [pt(first.poly, 0), pt(last.poly, 1), pt(last.poly, 2), pt(first.poly, 3)]
      else continue
      segs.push(roundedPath(corners, corners.map(() => 0)))
    }
    const path = (st: Stroke): string => `<path d="${segs.join('')}" fill="none" stroke="${T(tok(st.color, theme))}" stroke-width="${sw(st.w)}" stroke-linejoin="round" stroke-linecap="square"/>`
    if (h.edge !== null) parts.push(path(h.edge))
    parts.push(path(h))
  }

  // Silhouette outline around the whole diagram.
  if (o.outline !== null) {
    const ol = o.outline
    const poly = outerPoly(ol.pad * scale)
    parts.push(`<path d="${roundedPath(poly, poly.map(() => ol.radius * scale))}" fill="none" stroke="${T(tok(ol.color, theme))}" stroke-width="${sw(ol.w)}"/>`)
  }

  const cssFilter = adjustFilter(o.adjust)
  const attrs = [
    `viewBox="${vb.map(fmt).join(' ')}"`,
    `width="${fmt(size)}" height="${fmt(size)}"`,
    kase.label !== '' ? `role="img" aria-label="${escapeAttr(kase.label)}"` : '',
    o.shapeRendering !== 'auto' ? `shape-rendering="${o.shapeRendering}"` : '',
    cssFilter !== '' && ctx.inlineFilter !== false ? `style="filter:${cssFilter}"` : ''
  ].filter((a) => a !== '')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" ${attrs.join(' ')}>${parts.join('')}</svg>`
  return { svg, viewBox: vb, scale: s, tiles: out, strip: { offset, depth: strip.depth }, gap: butted ? 0 : f.gap, cssFilter }
}
