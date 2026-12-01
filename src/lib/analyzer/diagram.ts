// Our own SVG case diagrams (see "Layer 1" in docs/design-spec.md).
//
// F2L uses a three-quarter view of U, F and R. Last-layer diagrams look
// down on U with the adjacent side row folded out. Green is always in front.
import { FACELETS } from './facelets'
import type { Mask } from './sets'
import type { CubeState, Face } from './types'
import { at } from '../at'

export const FACE_COLORS: Record<Face, string> = {
  U: '#ffd500', // yellow
  D: '#ffffff', // white
  F: '#009b48', // green
  B: '#0046ad', // blue
  R: '#ff5800', // orange
  L: '#b71234' // red
}
const MASKED = '#9a9a9a'
const STROKE = '#1c1c1c'

export type View = 'full' | 'last-layer'

/** Every piece shown in full color. */
export const NO_MASK: Mask = () => 'regular'

/** Grid cell (x, y) of a sticker, with U's top-left sticker at (0, 0). */
function cellOf (face: Face, row: number, col: number): [number, number] | undefined {
  switch (face) {
    case 'U': return [col, row]
    case 'F': return [col, 3 + row]
    case 'R': return [3 + row, 2 - col]
    case 'B': return [2 - col, -1 - row]
    case 'L': return [-1 - row, col]
    case 'D': return undefined
  }
}

interface Sticker { face: Face, row: number, col: number, fill: string }

export function stickers (state: CubeState, mask: Mask): Sticker[] {
  const out: Sticker[] = []
  for (const orbit of ['EDGES', 'CORNERS'] as const) {
    const n = orbit === 'EDGES' ? 2 : 3
    FACELETS[orbit].forEach((slotStickers, slot) => {
      const piece = at(state[orbit].pieces, slot)
      const o = at(state[orbit].orientation, slot)
      slotStickers.forEach(([face, row, col], k) => {
        const [home] = at(at(FACELETS[orbit], piece), (((k - o) % n) + n) % n)
        const m = mask(orbit, piece)
        const fill =
          m === 'dim' ? MASKED : m === 'top-only' ? (home === 'U' ? FACE_COLORS.U : MASKED) : FACE_COLORS[home]
        out.push({ face, row, col, fill })
      })
    })
  }
  // Centers are always home once the closing rotation is applied.
  FACELETS.CENTERS.forEach((slotStickers) => {
    const [face, row, col] = at(slotStickers, 0)
    const dim = face === 'U' && mask('EDGES', 0) === 'dim'
    out.push({ face, row, col, fill: dim ? MASKED : FACE_COLORS[face] })
  })
  return out
}

type Point = readonly [number, number]
type Quad = readonly [Point, Point, Point, Point]

// Corners in face-local order: top-left, top-right, bottom-right, bottom-left.
// Shared corners keep the three visible faces joined along their edges.
const CUBE_FACES: Partial<Record<Face, Quad>> = {
  U: [[85, 31], [157, 46], [108, 79], [29, 55]],
  F: [[29, 55], [108, 79], [108, 165], [37, 125]],
  R: [[108, 79], [157, 46], [151, 119], [108, 165]]
}

function facePoint (quad: Quad, row: number, col: number): string {
  const u = col / 3
  const v = row / 3
  const [tl, tr, br, bl] = quad
  const [wtl, wtr, wbr, wbl] = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v]
  const blend = (axis: 0 | 1): number => tl[axis] * wtl + tr[axis] * wtr + br[axis] * wbr + bl[axis] * wbl
  return `${fmt(blend(0))},${fmt(blend(1))}`
}

export function renderDiagram (state: CubeState, mask: Mask, view: View, label: string): string {
  const all = stickers(state, mask)
  let shapes: string[]
  let vb: string
  if (view === 'full') {
    vb = '18 20 150 156'
    shapes = all.flatMap((s) => {
      const quad = CUBE_FACES[s.face]
      if (quad == null) return []
      const corners: Point[] = [[s.row, s.col], [s.row, s.col + 1], [s.row + 1, s.col + 1], [s.row + 1, s.col]]
      const points = corners.map(([row, col]) => facePoint(quad, row, col)).join(' ')
      return [`<polygon points="${points}" fill="${s.fill}"/>`]
    })
  } else {
    const thin = 0.4
    const gap = 0.08
    vb = '-0.5 -0.5 4 4'
    shapes = all.flatMap((s) => {
      if (s.face === 'D' || (s.face !== 'U' && s.row >= 1)) return []
      const cell = cellOf(s.face, s.row, s.col)
      if (cell == null) return []
      let [x, y] = cell
      let w = 1; let h = 1
      if (s.face === 'F') { y = 3; h = thin }
      if (s.face === 'B') { y = -thin; h = thin }
      if (s.face === 'R') { x = 3; w = thin }
      if (s.face === 'L') { x = -thin; w = thin }
      return [`<rect x="${fmt(x + gap / 2)}" y="${fmt(y + gap / 2)}" width="${fmt(w - gap)}" height="${fmt(h - gap)}" rx="0.1" fill="${s.fill}"/>`]
    })
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" role="img" aria-label="${escapeAttr(label)}">` +
    `<g stroke="${STROKE}" stroke-width="${view === 'full' ? 2 : 0.05}" stroke-linejoin="round">${shapes.join('')}</g></svg>`
  )
}

const fmt = (n: number): string => String(Math.round(n * 1000) / 1000)
const escapeAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
