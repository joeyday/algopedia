// The diagram engine's options: one fully specified object per design, plus the
// named values from the #48 research (palettes, presets for every mockup row)
// and the validation that JSON imports go through.
//
// Units: in the last-layer (plan) view one unit is one sticker pitch and the U
// face spans 0..3. The three-quarter view uses today's diagram.ts geometry (a
// 150 × 156 box), where unit-valued options are multiplied by K = 24, about
// one sticker pitch there. This follows the research's mockup renderer
// (.scratch/diagram-research/mockups/render.mjs), so its rows load exactly.

export const FORMAT_VERSION = 1

export type Theme = 'light' | 'dark'
/** A color, or one color per theme. */
export type Themed = string | { light: string, dark: string }
export type Face = 'U' | 'D' | 'F' | 'B' | 'R' | 'L'
export const FACES: readonly Face[] = ['U', 'D', 'F', 'B', 'R', 'L']
export const SET_IDS = ['F2L', 'ZBLS', 'OLL', 'EOLL', 'OCLL', 'PLL', 'CPLL', 'EPLL', 'ZBLL', 'COLL', 'CMLL'] as const
export type SetId = typeof SET_IDS[number]

export type Separator = 'stroke' | 'gap' | 'butt' | 'merge' | 'hairline' | 'join'
export type StripShape = 'flat' | 'miter' | 'persp'
export interface Plate { color: Themed, radius: number, pad: number, cover: 'all' | 'U' }
export interface Stroke { w: number, color: Themed }
export interface Frame { w: number, color: Themed, pad: number, radius: number }
export interface Stage { color: Themed, pad: number, radius: number }
export interface PerSet { depth?: number, hideMasked?: boolean }
/** What the three-quarter view may set differently from the plan view. */
export interface FullOverrides { sep?: Separator, gap?: number, stroke?: Stroke, radius?: number, plate?: Plate | null }

export interface DiagramOptions {
  theme: Theme
  /** Rendered width and height, in CSS px. */
  size: number
  palette: Record<Face, string>
  mask: Themed
  /** A tile is meant to read as gray; a hole as bare plastic (changes the C4 check). */
  maskRole: 'tile' | 'hole'
  /** Raise each sticker's chroma to the Display P3 gamut, keeping its OKLCH lightness and hue. */
  p3: boolean

  sep: Separator
  /** units: `gap` in sticker units. px: `gapPx` whole CSS px. masters: `masters` gives the px gap per render size. */
  gapMode: 'units' | 'px' | 'masters'
  gap: number
  gapPx: number
  masters: Array<[size: number, px: number]>
  /** The gap between the U face and the strips, as a multiple of the gap. */
  foldGap: number
  /** Snap plan-view edges to the CSS pixel grid. */
  snap: boolean
  stroke: Stroke
  nonScalingStroke: boolean
  /** Hairlines between different colors; `edge` draws a wider second tone under them (W3C C40). */
  hair: { w: number, color: Themed, edge: Stroke | null }
  /** "Join but divide": merged runs keep a thin divider, the fill mixed toward black by `tint`. */
  join: { w: number, tint: number }
  /** Round only the corners that face a different color (or nothing). */
  roundDiffOnly: boolean

  radius: number
  /** True: the radius is in sticker units and scales with the render size. False: `radiusPx` CSS px. */
  radiusScales: boolean
  radiusPx: number
  squircle: boolean

  strip: {
    depth: number
    shape: StripShape
    taper: number
    /** Extra space between the U face and the strips (detached strips), in sticker units. */
    offset: number
    /** A gap between strip stickers different from the U face's, or null for the same. */
    gap: number | null
    stroke: Stroke | null
    /** Opacity of the empty strip positions when masked side stickers are hidden. 0 hides them. */
    footprint: number
  }
  perSet: Partial<Record<SetId, PerSet>>

  plate: Plate | null
  /** A dimmed U face for PLL cases. */
  dimTop: Themed | null
  /** Dim every sticker except these (keys like U0,0 or F0,2), mixing them toward the mask by `amount`. */
  highlight: { keys: string[], amount: number } | null

  outline: Frame | null
  stage: Stage | null
  margin: number
  background: 'card' | 'page'
  surfaces: { light: { page: string, card: string }, dark: { page: string, card: string } }
  accent: Themed

  /** CSS filters, in percent and degrees. */
  adjust: { brightness: number, contrast: number, hue: number }
  element: 'auto' | 'rect' | 'path'
  shapeRendering: 'auto' | 'geometricPrecision' | 'crispEdges'

  full: FullOverrides
}

export const tok = (v: Themed, theme: Theme): string => (typeof v === 'string' ? v : v[theme])
export const isThemed = (v: Themed): v is { light: string, dark: string } => typeof v !== 'string'

// ---- Named values from the research ----

export interface Palette { name: string, colors: Record<Face, string>, mask: string, hole?: boolean }
export type PaletteId = 'today' | 'A' | 'B' | 'C' | 'visualcube' | 'cubingjs' | 'I1' | 'I2' | 'I3'
// U yellow, D white, F green, B blue, R orange, L red.
export const PALETTES: Record<PaletteId, Palette> = {
  today: { name: 'Today', colors: { U: '#ffd500', D: '#ffffff', F: '#009b48', B: '#0046ad', R: '#ff5800', L: '#b71234' }, mask: '#9a9a9a' },
  A: { name: 'A', colors: { U: '#ffde00', D: '#ffffff', F: '#64c568', B: '#3338b2', R: '#cf5a08', L: '#a30010' }, mask: '#818181' },
  B: { name: 'B', colors: { U: '#fcdd23', D: '#ffffff', F: '#00884e', B: '#038aff', R: '#f59244', L: '#f60002' }, mask: '#a2a2a2' },
  C: { name: 'C', colors: { U: '#fad42d', D: '#ffffff', F: '#1d7b4f', B: '#348fea', R: '#f39453', L: '#e80701' }, mask: '#2e2e2e' },
  visualcube: { name: 'VisualCube', colors: { U: '#fefe00', D: '#ffffff', F: '#00d800', B: '#0000f2', R: '#ffa100', L: '#ee0000' }, mask: '#404040' },
  cubingjs: { name: 'cubing.js', colors: { U: '#ffff00', D: '#ffffff', F: '#32cd32', B: '#2266ff', R: '#ffa500', L: '#ff0000' }, mask: '#555555' },
  I1: { name: 'I1', colors: { U: '#e5d30c', D: '#ffffff', F: '#03b669', B: '#4d52ec', R: '#ff6d00', L: '#cf3521' }, mask: '#393939' },
  I2: { name: 'I2', colors: { U: '#d9df00', D: '#ffffff', F: '#067902', B: '#5383fc', R: '#f08e07', L: '#f50039' }, mask: '#393939' },
  I3: { name: 'I3', colors: { U: '#f5d307', D: '#ffffff', F: '#00a864', B: '#36589d', R: '#ff5500', L: '#b70e19' }, mask: '#191919', hole: true }
}

export const MASKS: Array<{ name: string, value: Themed, hole?: boolean }> = [
  { name: 'Today #9a9a9a', value: '#9a9a9a' },
  { name: 'Light #aeaeae', value: '#aeaeae' },
  { name: 'cubing.js #555555', value: '#555555' },
  { name: 'VisualCube #404040', value: '#404040' },
  { name: 'X7 #484848', value: '#484848' },
  { name: 'I1/I2 #393939', value: '#393939' },
  { name: 'C #2e2e2e', value: '#2e2e2e' },
  { name: 'Hole #191919', value: '#191919', hole: true },
  { name: 'Theme token (M4)', value: { light: 'oklch(85% 0 0)', dark: 'oklch(36% 0 0)' } },
  { name: 'Theme token (X4)', value: { light: '#2e2e2e', dark: 'oklch(42% 0 0)' } }
]

export const PLATE_COLORS: Array<{ name: string, value: Themed }> = [
  { name: 'Black #000', value: '#000000' },
  { name: '#060606 (I2)', value: '#060606' },
  { name: '#0b0b0b (Q1, X7)', value: '#0b0b0b' },
  { name: '#141414 (I1)', value: '#141414' },
  { name: 'oklch(15% 0 0)', value: 'oklch(15% 0 0)' },
  { name: 'Dark gray L 32%', value: 'oklch(32% 0 0)' },
  { name: 'Mid gray L 58%', value: 'oklch(58% 0 0)' },
  { name: 'Theme plate (P7)', value: { light: 'oklch(24% 0 0)', dark: 'oklch(44% 0 0)' } },
  { name: 'Quiet plate (P8)', value: { light: 'oklch(86% 0 0)', dark: 'oklch(13% 0 0)' } }
]

export type Surfaces = DiagramOptions['surfaces']
export const SURFACES: Record<'today' | 'offWhite', Surfaces> = {
  today: { light: { page: 'oklch(98.5% 0.004 91)', card: 'oklch(100% 0 0)' }, dark: { page: 'oklch(19.9% 0.004 107)', card: 'oklch(23.8% 0.006 107)' } },
  offWhite: { light: { page: 'oklch(98.5% 0.004 91)', card: 'oklch(97% 0 0)' }, dark: { page: 'oklch(19.9% 0.004 107)', card: 'oklch(23.8% 0.006 107)' } }
} as const

export const ACCENTS: Array<{ name: string, value: Themed }> = [
  { name: 'Today’s green', value: { light: 'oklch(47.8% 0.098 165)', dark: 'oklch(73.9% 0.123 167)' } },
  { name: 'Violet, hue 305', value: { light: 'oklch(52% 0.15 305)', dark: 'oklch(78% 0.12 305)' } },
  { name: 'Neutral (ink)', value: { light: 'oklch(22.7% 0.004 85)', dark: 'oklch(94% 0.005 95)' } },
  { name: 'Magenta, hue 330', value: { light: 'oklch(52% 0.15 330)', dark: 'oklch(78% 0.12 330)' } },
  { name: 'Teal, hue 200', value: { light: 'oklch(52% 0.15 200)', dark: 'oklch(78% 0.12 200)' } }
]

export const DIM_TOP: Themed = { light: 'oklch(90% 0.05 95)', dark: 'oklch(52% 0.05 95)' }
export const SIZES = [64, 72, 80, 96, 120, 180] as const
export const MASTERS: Array<[number, number]> = [[64, 1], [96, 1], [120, 2], [180, 2]]

/** Everything as the mockup renderer's defaults: today's plan view. */
export const DEFAULTS: DiagramOptions = {
  theme: 'light',
  size: 96,
  palette: { ...PALETTES.today.colors },
  mask: '#9a9a9a',
  maskRole: 'tile',
  p3: false,
  sep: 'stroke',
  gapMode: 'units',
  gap: 0.08,
  gapPx: 1,
  masters: MASTERS.map(([s, p]) => [s, p]),
  foldGap: 1,
  snap: false,
  stroke: { w: 0.05, color: '#1c1c1c' },
  nonScalingStroke: false,
  hair: { w: 0.04, color: '#1c1c1c', edge: null },
  join: { w: 0.03, tint: 0.35 },
  roundDiffOnly: false,
  radius: 0.1,
  radiusScales: true,
  radiusPx: 2,
  squircle: false,
  strip: { depth: 0.4, shape: 'flat', taper: 0.25, offset: 0, gap: null, stroke: null, footprint: 0 },
  perSet: {},
  plate: null,
  dimTop: null,
  highlight: null,
  outline: null,
  stage: null,
  margin: 0.1,
  background: 'card',
  surfaces: structuredClone(SURFACES.today),
  accent: { light: 'oklch(47.8% 0.098 165)', dark: 'oklch(73.9% 0.123 167)' },
  adjust: { brightness: 100, contrast: 100, hue: 0 },
  element: 'auto',
  shapeRendering: 'auto',
  full: {}
}

// ---- Presets: every row of the mockup viewer ----

/** A mockup row's parameters, in the mockup renderer's own shape. */
interface MockParams {
  palette?: PaletteId
  sep?: Separator
  gap?: number
  stroke?: { w?: number, color?: Themed }
  hair?: { w?: number, color?: Themed, edge?: Stroke | null }
  radius?: number
  strip?: Partial<{ depth: number, shape: StripShape, taper: number, offset: number, gap: number | null, stroke: Stroke }>
  plate?: Plate | null
  mask?: Themed
  outline?: Frame | null
  dimTop?: Themed | null
  margin?: number
  snap?: boolean
  full?: FullOverrides
  perSet?: Partial<Record<SetId, { strip?: { depth?: number, hideMasked?: boolean }, dimTop?: Themed }>>
  px?: { gap: Record<number, number>, stripGap?: Record<number, number> }
  stage?: Stage
}

const BLACK = '#000000'
const plate = (color: Themed, radius = 0.15, extra: Partial<Plate> = {}): Plate => ({ color, radius, pad: 0.04, cover: 'all', ...extra })
const TODAY: MockParams = { full: { sep: 'stroke', gap: 0, stroke: { w: 2 / 24, color: '#1c1c1c' }, radius: 0 } }
const ON_BLACK: MockParams = { sep: 'gap', plate: plate(BLACK) }
const SNAP_PX = { gap: { 64: 1, 96: 1, 180: 2 }, stripGap: { 64: 2, 96: 2, 180: 4 } }
const PLATE_0B = plate('#0b0b0b', 0.12)
const DEEP = { strip: { depth: 0.6 } }
const VC: MockParams = {
  palette: 'visualcube',
  sep: 'gap',
  gap: 0.15,
  radius: 0,
  plate: { color: BLACK, radius: 0.135, pad: 0.045, cover: 'U' },
  strip: { depth: 0.41, shape: 'persp', taper: 0.256, offset: -0.013, gap: 0.03, stroke: { w: 0.054, color: BLACK } },
  full: { plate: { color: BLACK, radius: 0.135, pad: 0.045, cover: 'all' }, gap: 0.15 }
}
const CJ: MockParams = { palette: 'cubingjs', sep: 'stroke', gap: 0, radius: 0, stroke: { w: 0.0625, color: BLACK }, strip: { depth: 0.4375, shape: 'miter' } }
const C_PLATE: MockParams = { palette: 'C', sep: 'gap', gap: 0.08, radius: 0.06, plate: plate(BLACK, 0.15), strip: { depth: 0.5 } }
const X7: MockParams = {
  palette: 'C',
  mask: '#484848',
  sep: 'gap',
  snap: true,
  px: SNAP_PX,
  plate: plate('#0b0b0b', 0.12),
  radius: 0.04,
  strip: { depth: 0.45 },
  perSet: { PLL: DEEP, COLL: DEEP, ZBLL: DEEP, CMLL: DEEP }
}

export interface Preset { id: string, name: string, group: string, params: MockParams, background?: 'card' | 'page' }
const rows = (group: string, list: Array<[string, string, MockParams, ('card' | 'page')?]>): Preset[] =>
  list.map(([id, name, params, background]) => (background !== undefined ? { id, name, group, params, background } : { id, name, group, params }))

export const PRESETS: Preset[] = [
  ...rows('Complete systems', [
    ['T0', 'Today', TODAY],
    ['VC', 'VisualCube imitation', VC],
    ['CJ', 'cubing.js imitation', CJ],
    ['X1', 'Plate, palette C', C_PLATE],
    ['X2', 'X1 + merged same colours', { ...C_PLATE, sep: 'merge' }],
    ['X3', 'Set-tuned: U plate, detached strips', {
      palette: 'C',
      sep: 'gap',
      gap: 0.08,
      radius: 0.06,
      plate: plate(BLACK, 0.15, { pad: 0.06, cover: 'U' }),
      strip: { depth: 0.45, offset: 0.1 },
      full: { plate: plate(BLACK, 0.15) },
      perSet: { PLL: { strip: { depth: 0.6 }, dimTop: { light: 'oklch(88% 0.05 95)', dark: 'oklch(50% 0.05 95)' } }, ZBLL: { strip: { depth: 0.6 } } }
    }],
    ['X4', 'No plate, theme outline, palette C', {
      palette: 'C', sep: 'stroke', gap: 0.06, radius: 0.08, stroke: { w: 0.04, color: { light: '#1c1c1c', dark: 'oklch(14% 0 0)' } }, mask: { light: '#2e2e2e', dark: 'oklch(42% 0 0)' }, strip: { depth: 0.5 }
    }],
    ['X5', 'Butted, hairlines between colours, C', {
      palette: 'C', sep: 'hairline', hair: { w: 0.035, color: { light: '#1c1c1c', dark: 'oklch(12% 0 0)' } }, mask: { light: '#2e2e2e', dark: 'oklch(42% 0 0)' }, strip: { depth: 0.5, offset: 0.1 }
    }],
    ['X6', 'X1 structure, today’s palette', { ...C_PLATE, palette: 'today', mask: '#555555' }],
    ['X7', 'Whole-px gaps on dark plate, palette C', X7],
    ['X8', 'X7 on a mid-gray stage', { ...X7, stage: { color: '#7a7a7a', pad: 0.12, radius: 0.22 }, margin: 0.18 }]
  ]),
  ...rows('Round-2 proposals', [
    ['Q0', 'Today', TODAY],
    ['Q1', 'Whole-px gaps on dark plate', { sep: 'gap', snap: true, px: SNAP_PX, plate: PLATE_0B, radius: 0.04 }],
    ['Q2', 'Q1 + merged same colours', { sep: 'merge', snap: true, px: SNAP_PX, plate: PLATE_0B, radius: 0.04 }],
    ['Q3', 'Two-tone hairline between colours (C40)', { sep: 'hairline', hair: { w: 0.05, color: '#111111', edge: { w: 0.11, color: '#f5f5f5' } } }],
    ['Q4', '0.6 strips for PLL, COLL, ZBLL, CMLL', { perSet: { PLL: DEEP, COLL: DEEP, ZBLL: DEEP, CMLL: DEEP } }],
    ['Q5', 'PLL ring: full-square side stickers', { perSet: { PLL: { strip: { depth: 1 } } } }],
    ['Q6', 'OLL side marks only where yellow faces out', { perSet: { OLL: { strip: { hideMasked: true } } } }],
    ['Q7', 'Mid-gray stage around dark plate, mask #484848', { sep: 'gap', plate: plate('#0b0b0b'), stage: { color: '#7a7a7a', pad: 0.12, radius: 0.22 }, margin: 0.18, mask: '#484848' }]
  ]),
  ...rows('Separators', [
    ['S0', 'Today: stroke + gap', TODAY],
    ['S1', 'Shared stroke, butted', { sep: 'stroke', gap: 0 }],
    ['S2', 'Gap on page', { sep: 'gap' }],
    ['S3', 'Wide gap on page', { sep: 'gap', gap: 0.12 }],
    ['S4', 'Gap on black plate', ON_BLACK],
    ['S5', 'Butted, no separator', { sep: 'butt' }],
    ['S6', 'Merged same colours, gap on page', { sep: 'merge' }],
    ['S7', 'Merged same colours, black plate', { sep: 'merge', plate: plate(BLACK) }],
    ['S8', 'Hairline only between different colours', { sep: 'hairline' }],
    ['S9', 'Stroke as theme token', { stroke: { w: 0.05, color: { light: '#1c1c1c', dark: 'oklch(72% 0 0)' } } }],
    ['S10', 'Gap on page, snapped to CSS px', { sep: 'gap', snap: true }]
  ]),
  ...rows('Plates', [
    ['P0', 'Today (no plate)', TODAY],
    ['P1', 'No plate, gap on page', { sep: 'gap' }],
    ['P2', 'Black, square', { sep: 'gap', plate: plate(BLACK, 0) }],
    ['P3', 'Black, r 0.15', { sep: 'gap', plate: plate(BLACK, 0.15) }],
    ['P4', 'Black, r 0.4', { sep: 'gap', plate: plate(BLACK, 0.4) }],
    ['P5', 'Dark gray L32%', { sep: 'gap', plate: plate('oklch(32% 0 0)') }],
    ['P6', 'Mid gray L58%', { sep: 'gap', plate: plate('oklch(58% 0 0)') }],
    ['P7', 'Theme plate: dark / lifted', { sep: 'gap', plate: plate({ light: 'oklch(24% 0 0)', dark: 'oklch(44% 0 0)' }) }],
    ['P8', 'Quiet plate: light gray / near black', { sep: 'gap', plate: plate({ light: 'oklch(86% 0 0)', dark: 'oklch(13% 0 0)' }) }],
    ['P9', 'Black under U only, strips on page', { sep: 'gap', plate: plate(BLACK, 0.15, { cover: 'U', pad: 0.06 }), strip: { offset: 0.1 } }]
  ]),
  ...rows('Sticker shape', [
    ['R0', 'Today: r 0.1, stroke + gap', TODAY],
    ['R1', 'Square, r 0', { radius: 0 }],
    ['R2', 'r 0.2', { radius: 0.2 }],
    ['R3', 'r 0.3', { radius: 0.3 }],
    ['R4', 'Circles and pills, r 0.5', { radius: 0.5 }],
    ['R5', 'Black plate, r 0.04', { ...ON_BLACK, radius: 0.04 }],
    ['R6', 'Black plate, r 0.2', { ...ON_BLACK, radius: 0.2 }],
    ['R7', 'Black plate, circles', { ...ON_BLACK, radius: 0.5 }]
  ]),
  ...rows('Strip depth and shape', [
    ['D0', 'Today: 0.4 flat', TODAY],
    ['D1', '0.5 flat', { strip: { depth: 0.5 } }],
    ['D2', '0.6 flat', { strip: { depth: 0.6 } }],
    ['D3', '0.5 mitered (cubing.js-like)', { strip: { depth: 0.5, shape: 'miter' } }],
    ['D4', '0.5 perspective taper', { strip: { depth: 0.5, shape: 'persp' } }],
    ['D5', '0.5 detached', { strip: { depth: 0.5, offset: 0.12 } }],
    ['D6', '0.6 detached', { strip: { depth: 0.6, offset: 0.12 } }],
    ['D7', '0.6 detached, black U plate', { sep: 'gap', strip: { depth: 0.6, offset: 0.12 }, plate: plate(BLACK, 0.15, { cover: 'U', pad: 0.06 }) }]
  ]),
  ...rows('Mask colour', [
    ['M0', 'Today #9a9a9a', TODAY],
    ['M1', 'Light #aeaeae', { mask: '#aeaeae' }],
    ['M2', 'cubing.js #555555', { mask: '#555555' }],
    ['M3', 'VisualCube #404040', { mask: '#404040' }],
    ['M4', 'Theme token: light / dark', { mask: { light: 'oklch(85% 0 0)', dark: 'oklch(36% 0 0)' } }],
    ['M5', 'Dimmed U face on PLL', { dimTop: DIM_TOP }]
  ]),
  ...rows('Silhouette outline', [
    ['O0', 'Today', TODAY],
    ['O1', 'Today + silhouette', { outline: { w: 0.04, pad: 0.07, radius: 0.15, color: { light: '#1c1c1c', dark: 'oklch(72% 0 0)' } } }],
    ['O2', 'Gap on page', { sep: 'gap' }],
    ['O3', 'Gap on page + silhouette', { sep: 'gap', outline: { w: 0.04, pad: 0.07, radius: 0.15, color: { light: 'oklch(45% 0 0)', dark: 'oklch(72% 0 0)' } } }],
    ['O4', 'Black plate + dark-mode rim', { ...ON_BLACK, outline: { w: 0.03, pad: 0.055, radius: 0.17, color: { light: 'oklch(0% 0 0 / 0)', dark: 'oklch(55% 0 0)' } } }]
  ]),
  ...rows('Palettes', [
    ['K0', 'Today’s palette, today', TODAY],
    ['K1', 'A, today’s structure', { palette: 'A' }],
    ['K2', 'B, today’s structure', { palette: 'B' }],
    ['K3', 'C, today’s structure', { palette: 'C' }],
    ['K4', 'Today’s palette, black plate', { ...ON_BLACK }],
    ['K5', 'A, black plate', { ...ON_BLACK, palette: 'A' }],
    ['K6', 'B, black plate', { ...ON_BLACK, palette: 'B' }],
    ['K7', 'C, black plate', { ...ON_BLACK, palette: 'C' }]
  ]),
  ...rows('Backgrounds: card vs page', [
    ['B1', 'Today on card', TODAY, 'card'],
    ['B2', 'Today on page', TODAY, 'page'],
    ['B3', 'Gap, no plate, on card', { sep: 'gap' }, 'card'],
    ['B4', 'Gap, no plate, on page', { sep: 'gap' }, 'page'],
    ['B5', 'Black plate on card', ON_BLACK, 'card'],
    ['B6', 'Black plate on page', ON_BLACK, 'page']
  ])
]

/** A preset as a full set of options, keeping the row's theme and size. */
export function presetOptions (preset: Preset, keep: Pick<DiagramOptions, 'theme' | 'size'> = DEFAULTS): DiagramOptions {
  const p = preset.params
  const o = structuredClone(DEFAULTS)
  o.theme = keep.theme
  o.size = keep.size
  const pal = PALETTES[p.palette ?? 'today']
  o.palette = { ...pal.colors }
  o.mask = p.mask ?? pal.mask
  o.maskRole = p.mask === undefined && pal.hole === true ? 'hole' : 'tile'
  if (p.sep !== undefined) o.sep = p.sep
  if (p.gap !== undefined) o.gap = p.gap
  if (p.stroke !== undefined) o.stroke = { ...o.stroke, ...p.stroke }
  if (p.hair !== undefined) o.hair = { ...o.hair, ...p.hair }
  if (p.radius !== undefined) o.radius = p.radius
  if (p.strip !== undefined) o.strip = { ...o.strip, ...p.strip }
  if (p.plate !== undefined) o.plate = p.plate === null ? null : { ...p.plate }
  if (p.outline !== undefined) o.outline = p.outline
  if (p.dimTop !== undefined) o.dimTop = p.dimTop
  if (p.margin !== undefined) o.margin = p.margin
  if (p.snap !== undefined) o.snap = p.snap
  if (p.stage !== undefined) o.stage = p.stage
  if (p.full !== undefined) o.full = structuredClone(p.full)
  if (p.px !== undefined) {
    // Whole-px gaps per size, with the fold gap a fixed multiple of the gap.
    // The research gave 64, 96 and 180 px; 120 px takes the 2 px the issue names.
    o.gapMode = 'masters'
    const sizes = Object.keys(p.px.gap).map(Number)
    o.masters = MASTERS.filter(([s]) => s === 120 || sizes.includes(s)).map(([s, g]) => [s, p.px?.gap[s] ?? g])
    const g = p.px.gap[64] ?? 1
    o.foldGap = (p.px.stripGap?.[64] ?? g) / g
  }
  for (const [set, v] of Object.entries(p.perSet ?? {}) as Array<[SetId, NonNullable<MockParams['perSet']>[SetId]]>) {
    if (v?.strip !== undefined) o.perSet[set] = { ...v.strip }
    if (v?.dimTop !== undefined && set === 'PLL') o.dimTop = v.dimTop
  }
  if (preset.background !== undefined) o.background = preset.background
  return o
}

export const TODAY_PRESET = PRESETS[0] as Preset
export const todayOptions = (keep?: Pick<DiagramOptions, 'theme' | 'size'>): DiagramOptions => presetOptions(TODAY_PRESET, keep)

// ---- Validation for imports ----

export class OptionsError extends Error {}

type Check = (v: unknown, path: string) => void
const fail = (path: string, why: string): never => { throw new OptionsError(`${path}: ${why}`) }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (min: number, max: number): Check => (v, p) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(p, 'should be a number')
  else if (v < min || v > max) fail(p, `should be from ${min} to ${max}`)
}
const bool: Check = (v, p) => { if (typeof v !== 'boolean') fail(p, 'should be true or false') }
const oneOf = (...values: string[]): Check => (v, p) => { if (typeof v !== 'string' || !values.includes(v)) fail(p, `should be one of ${values.join(', ')}`) }
const color: Check = (v, p) => {
  if (typeof v !== 'string' || v.length > 80 || !/^(#[0-9a-fA-F]{3,8}|(oklch|rgb|rgba|color)\([^)]*\)|transparent|black|white)$/.test(v.trim())) fail(p, 'should be a CSS color (hex, oklch(), rgb() or color())')
}
const themed: Check = (v, p) => {
  if (typeof v === 'string') { color(v, p); return }
  shape({ light: color, dark: color })(v, p)
}
const nullable = (c: Check): Check => (v, p) => { if (v !== null) c(v, p) }
function shape (fields: Record<string, Check>, optional = false): Check {
  return (v, p) => {
    if (!isObj(v)) { fail(p, 'should be an object'); return }
    for (const k of Object.keys(v)) if (!(k in fields)) fail(`${p}.${k}`, 'is not a known field')
    for (const [k, c] of Object.entries(fields)) {
      if (!(k in v)) { if (!optional) fail(`${p}.${k}`, 'is missing'); continue }
      c(v[k], `${p}.${k}`)
    }
  }
}
const strokeCheck = shape({ w: num(0, 1), color: themed })
const plateCheck = shape({ color: themed, radius: num(0, 2), pad: num(-1, 1), cover: oneOf('all', 'U') })
const frameCheck = shape({ w: num(0, 1), color: themed, pad: num(-1, 1), radius: num(0, 2) })
const SEPARATORS = ['stroke', 'gap', 'butt', 'merge', 'hairline', 'join']

const OPTIONS_CHECK = shape({
  theme: oneOf('light', 'dark'),
  size: num(16, 720),
  palette: shape(Object.fromEntries(FACES.map((f) => [f, color]))),
  mask: themed,
  maskRole: oneOf('tile', 'hole'),
  p3: bool,
  sep: oneOf(...SEPARATORS),
  gapMode: oneOf('units', 'px', 'masters'),
  gap: num(0, 0.5),
  gapPx: num(0, 20),
  masters: (v, p) => {
    if (!Array.isArray(v) || v.length === 0 || v.length > 12) { fail(p, 'should be a list of [size, px] pairs'); return }
    v.forEach((pair, i) => {
      if (!Array.isArray(pair) || pair.length !== 2) fail(`${p}[${i}]`, 'should be [size, px]')
      else { num(16, 720)(pair[0], `${p}[${i}][0]`); num(0, 20)(pair[1], `${p}[${i}][1]`) }
    })
  },
  foldGap: num(0, 10),
  snap: bool,
  stroke: strokeCheck,
  nonScalingStroke: bool,
  hair: shape({ w: num(0, 1), color: themed, edge: nullable(strokeCheck) }),
  join: shape({ w: num(0, 0.5), tint: num(0, 1) }),
  roundDiffOnly: bool,
  radius: num(0, 0.5),
  radiusScales: bool,
  radiusPx: num(0, 100),
  squircle: bool,
  strip: shape({
    depth: num(0, 1),
    shape: oneOf('flat', 'miter', 'persp'),
    taper: num(0, 1),
    offset: num(-1, 1),
    gap: nullable(num(0, 0.5)),
    stroke: nullable(strokeCheck),
    footprint: num(0, 1)
  }),
  perSet: (v, p) => {
    if (!isObj(v)) { fail(p, 'should be an object'); return }
    for (const [k, x] of Object.entries(v)) {
      if (!(SET_IDS as readonly string[]).includes(k)) fail(`${p}.${k}`, 'is not a known set')
      shape({ depth: num(0, 1), hideMasked: bool }, true)(x, `${p}.${k}`)
    }
  },
  plate: nullable(plateCheck),
  dimTop: nullable(themed),
  highlight: nullable(shape({
    keys: (v, p) => {
      if (!Array.isArray(v) || v.length > 54) { fail(p, 'should be a list of sticker keys'); return }
      v.forEach((k, i) => { if (typeof k !== 'string' || !/^[UDFBRL][0-2],[0-2]$/.test(k)) fail(`${p}[${i}]`, 'should be a sticker key like U0,0') })
    },
    amount: num(0, 1)
  })),
  outline: nullable(frameCheck),
  stage: nullable(shape({ color: themed, pad: num(0, 1), radius: num(0, 2) })),
  margin: num(0, 1),
  background: oneOf('card', 'page'),
  surfaces: shape({ light: shape({ page: color, card: color }), dark: shape({ page: color, card: color }) }),
  accent: themed,
  adjust: shape({ brightness: num(0, 300), contrast: num(0, 400), hue: num(-360, 360) }),
  element: oneOf('auto', 'rect', 'path'),
  shapeRendering: oneOf('auto', 'geometricPrecision', 'crispEdges'),
  full: shape({ sep: oneOf(...SEPARATORS), gap: num(0, 0.5), stroke: strokeCheck, radius: num(0, 0.5), plate: nullable(plateCheck) }, true)
})

/** A shared configuration: a named row of the lab. */
export interface Configuration { version: number, name: string, options: DiagramOptions }

/** Check an imported configuration, throwing an OptionsError that names the bad field. */
export function parseConfiguration (v: unknown): Configuration {
  if (!isObj(v)) fail('configuration', 'should be a JSON object')
  const c = v as Record<string, unknown>
  for (const k of Object.keys(c)) if (!['version', 'name', 'options'].includes(k)) fail(k, 'is not a known field')
  if (c.version !== FORMAT_VERSION) fail('version', `should be ${FORMAT_VERSION}`)
  if (typeof c.name !== 'string' || c.name.trim() === '' || c.name.length > 200) fail('name', 'should be a name of 1 to 200 characters')
  OPTIONS_CHECK(c.options, 'options')
  return structuredClone(c) as unknown as Configuration
}
