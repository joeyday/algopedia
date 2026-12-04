// Every option of a design as a control. Named values from the research are
// choices; continuous values also get sliders or pickers.
import {
  ACCENTS, DIM_TOP, FACES, MASKS, MASTERS, PALETTES, PLATE_COLORS, SET_IDS, SIZES, SURFACES,
  type DiagramOptions, type Face, type PaletteId, type Plate, type Separator, type SetId, type Stroke, type Themed
} from '../diagram-engine/options'
import { checkbox, colorField, h, namedValues, select, slider, themedField, type Notify } from './dom'

const FACE_NAMES: Record<Face, string> = { U: 'U (yellow)', D: 'D (white)', F: 'F (green)', B: 'B (blue)', R: 'R (orange)', L: 'L (red)' }
const BLACK_PLATE = (): Plate => ({ color: '#000000', radius: 0.15, pad: 0.04, cover: 'all' })

/** The named separators: each sets the options that make it. */
function separators (o: DiagramOptions): Array<[string, (o: DiagramOptions) => void]> {
  const base = (sep: Separator, extra: (o: DiagramOptions) => void = () => {}) => (x: DiagramOptions) => { x.sep = sep; x.roundDiffOnly = false; extra(x) }
  return [
    ['Stroke plus gap (today)', base('stroke', (x) => { x.gap = 0.08; x.stroke = { w: 0.05, color: '#1c1c1c' }; x.plate = null })],
    ['Shared stroke (butted)', base('stroke', (x) => { x.gap = 0; x.plate = null })],
    ['Gap on the page', base('gap', (x) => { x.gap = 0.08; x.plate = null })],
    ['Wide gap on the page', base('gap', (x) => { x.gap = 0.12; x.plate = null })],
    ['Gap on a plate', base('gap', (x) => { x.gap = 0.08; x.plate ??= BLACK_PLATE() })],
    ['Butted', base('butt', (x) => { x.plate = null })],
    ['Merged same colors, on the page', base('merge', (x) => { x.plate = null })],
    ['Merged same colors, on a plate', base('merge', (x) => { x.plate ??= BLACK_PLATE() })],
    ['Hairline only between different colors', base('hairline', (x) => { x.hair = { w: 0.04, color: '#1c1c1c', edge: null } })],
    ['Two-tone C40 hairline', base('hairline', (x) => { x.hair = { w: 0.05, color: '#111111', edge: { w: 0.11, color: '#f5f5f5' } } })],
    ['Stroke that changes with the theme', base('stroke', (x) => { x.stroke = { w: 0.05, color: { light: '#1c1c1c', dark: 'oklch(72% 0 0)' } } })],
    ['Theme-adaptive outline (card as separator in dark mode)', base('stroke', (x) => { x.stroke = { w: 0.05, color: { light: '#1c1c1c', dark: o.surfaces.dark.card } } })],
    ['Join but divide', base('join', (x) => { x.join = { w: 0.03, tint: 0.35 } })],
    ['Gap, rounding only corners that face a different color', base('gap', (x) => { x.roundDiffOnly = true })]
  ]
}

function section (title: string, open: Set<string>, ...children: Array<HTMLElement | null>): HTMLElement {
  const d = h('details', { class: 'section', 'data-section': title }, h('summary', { text: title }), ...children)
  d.open = open.has(title)
  d.addEventListener('toggle', () => { if (d.open) open.add(title); else open.delete(title) })
  return d
}

const strokeControls = (label: string, get: () => Stroke, set: (s: Stroke) => void, notify: Notify, scale = 1): HTMLElement[] => [
  slider(`${label} width`, () => get().w * scale, (w) => set({ ...get(), w: w / scale }), notify, { min: 0, max: scale === 1 ? 0.3 : 6, step: scale === 1 ? 0.005 : 0.1, unit: scale === 1 ? 'sticker' : '3/4 units' }),
  themedField(`${label} color`, () => get().color, (color) => set({ ...get(), color }), notify)
]

function plateControls (label: string, get: () => Plate | null, set: (p: Plate | null) => void, notify: Notify): HTMLElement[] {
  const p = get()
  const out: HTMLElement[] = [checkbox(label, () => get() !== null, (on) => set(on ? BLACK_PLATE() : null), notify, 'rebuild')]
  if (p === null) return out
  const edit = (f: (x: Plate) => void): void => { const x = get(); if (x !== null) { const y = { ...x }; f(y); set(y) } }
  out.push(
    namedValues('Plate color', PLATE_COLORS.map((c): [string, Themed] => [c.name, c.value]), (color) => edit((x) => { x.color = color }), notify),
    themedField('Plate color', () => get()?.color ?? '#000000', (color) => edit((x) => { x.color = color }), notify),
    slider('Plate corner radius', () => get()?.radius ?? 0, (r) => edit((x) => { x.radius = r }), notify, { min: 0, max: 0.6, step: 0.005, named: [['square', 0], ['0.12', 0.12], ['0.15', 0.15], ['0.4', 0.4]] }),
    slider('Plate padding', () => get()?.pad ?? 0, (v) => edit((x) => { x.pad = v }), notify, { min: -0.1, max: 0.4, step: 0.005, named: [['0.04', 0.04], ['0.06', 0.06]] }),
    select('Plate covers', () => get()?.cover ?? 'all', (c) => edit((x) => { x.cover = c }), notify, [['all', 'the whole diagram'], ['U', 'the U face only']])
  )
  return out
}

/** A net of every sticker, to choose which stay bright when highlighting. */
function stickerPicker (o: DiagramOptions, notify: Notify): HTMLElement {
  const keys = new Set(o.highlight?.keys ?? [])
  const at: Record<Face, [number, number]> = { U: [3, 0], L: [0, 3], F: [3, 3], R: [6, 3], B: [9, 3], D: [3, 6] }
  const grid = h('div', { class: 'net', role: 'group', 'aria-label': 'Stickers to keep bright' })
  for (const f of FACES) {
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const key = `${f}${row},${col}`
        const [x, y] = at[f]
        const b = h('button', { type: 'button', class: `sticker f${f}`, 'aria-pressed': keys.has(key) ? 'true' : 'false', title: key, 'aria-label': key })
        b.style.gridColumn = String(x + col + 1)
        b.style.gridRow = String(y + row + 1)
        b.style.background = o.palette[f]
        b.addEventListener('click', () => {
          if (keys.has(key)) keys.delete(key); else keys.add(key)
          b.setAttribute('aria-pressed', keys.has(key) ? 'true' : 'false')
          if (o.highlight !== null) o.highlight = { ...o.highlight, keys: [...keys] }
          notify('change')
        })
        grid.append(b)
      }
    }
  }
  return grid
}

export function buildControls (o: DiagramOptions, notify: Notify, open: Set<string>): HTMLElement[] {
  const sections: HTMLElement[] = []

  // Palette and mask.
  sections.push(section('Sticker palette and mask', open,
    namedValues('Palette', Object.entries(PALETTES).map(([id, p]): [string, PaletteId] => [p.name, id as PaletteId]), (id) => {
      const p = PALETTES[id]
      o.palette = { ...p.colors }
      o.mask = p.mask
      o.maskRole = p.hole === true ? 'hole' : 'tile'
    }, notify),
    ...FACES.map((f) => colorField(FACE_NAMES[f], () => o.palette[f], (v) => { o.palette[f] = v }, notify)),
    checkbox('Display P3: raise chroma to the P3 gamut (keeps lightness and hue)', () => o.p3, (v) => { o.p3 = v }, notify),
    namedValues('Mask', MASKS.map((m): [string, (typeof MASKS)[number]] => [m.name, m]), (m) => { o.mask = m.value; o.maskRole = m.hole === true ? 'hole' : 'tile' }, notify),
    themedField('Mask', () => o.mask, (v) => { o.mask = v }, notify),
    select('Mask reads as', () => o.maskRole, (v) => { o.maskRole = v }, notify, [['tile', 'a gray tile'], ['hole', 'a hole in the body']]),
    checkbox('Dimmed U face for PLL', () => o.dimTop !== null, (v) => { o.dimTop = v ? DIM_TOP : null }, notify, 'rebuild'),
    o.dimTop !== null ? themedField('Dimmed U face', () => o.dimTop ?? DIM_TOP, (v) => { o.dimTop = v }, notify) : null
  ))

  // Separators.
  sections.push(section('Separators', open,
    namedValues('Separator', separators(o), (apply) => apply(o), notify),
    select('Separator kind', () => o.sep, (v) => { o.sep = v }, notify, [
      ['stroke', 'stroke round each sticker'], ['gap', 'gap'], ['butt', 'butted'], ['merge', 'merged same colors'], ['hairline', 'hairline between different colors'], ['join', 'join but divide']
    ], 'rebuild'),
    checkbox('Round only the corners that face a different color', () => o.roundDiffOnly, (v) => { o.roundDiffOnly = v }, notify),
    ...(o.sep === 'hairline'
      ? [
          ...strokeControls('Hairline', () => o.hair, (s) => { o.hair = { ...o.hair, ...s } }, notify),
          checkbox('Two-tone: a wider second tone under the hairline (C40)', () => o.hair.edge !== null, (v) => { o.hair.edge = v ? { w: 0.11, color: '#f5f5f5' } : null }, notify, 'rebuild'),
          ...(o.hair.edge !== null ? strokeControls('Second tone', () => o.hair.edge ?? { w: 0.11, color: '#f5f5f5' }, (s) => { o.hair.edge = s }, notify) : [])
        ]
      : []),
    ...(o.sep === 'join'
      ? [
          slider('Divider width', () => o.join.w, (v) => { o.join.w = v }, notify, { min: 0, max: 0.2, step: 0.005, unit: 'sticker' }),
          slider('Divider tint (toward black)', () => o.join.tint, (v) => { o.join.tint = v }, notify, { min: 0, max: 1, step: 0.01 })
        ]
      : []),
    h('p', { class: 'hint', text: 'Merging never crosses the fold or a corner-only contact.' })
  ))

  // Stroke and gap.
  sections.push(section('Stroke and gap', open,
    ...strokeControls('Stroke', () => o.stroke, (s) => { o.stroke = s }, notify),
    checkbox('vector-effect: non-scaling-stroke', () => o.nonScalingStroke, (v) => { o.nonScalingStroke = v }, notify),
    select('Gap measured in', () => o.gapMode, (v) => { o.gapMode = v }, notify, [['units', 'sticker units'], ['px', 'whole CSS pixels'], ['masters', 'size masters (its own px spec per size)']], 'rebuild'),
    o.gapMode === 'units' ? slider('Gap', () => o.gap, (v) => { o.gap = v }, notify, { min: 0, max: 0.3, step: 0.005, unit: 'sticker', named: [['0', 0], ['0.06', 0.06], ['0.08 (today)', 0.08], ['0.12 (wide)', 0.12], ['0.15 (VisualCube)', 0.15]] }) : null,
    o.gapMode === 'px' ? slider('Gap', () => o.gapPx, (v) => { o.gapPx = v }, notify, { min: 0, max: 6, step: 1, unit: 'CSS px' }) : null,
    ...(o.gapMode === 'masters'
      ? o.masters.map((m, i) => slider(`Gap at ${m[0]} px`, () => o.masters[i]?.[1] ?? 1, (v) => { const x = o.masters[i]; if (x !== undefined) x[1] = v }, notify, { min: 0, max: 6, step: 1, unit: 'CSS px' }))
      : []),
    o.gapMode === 'masters' ? h('p', { class: 'hint', text: `Default spec: ${MASTERS.map(([s, p]) => `${p} px at ${s}`).join(', ')}. Other sizes use the nearest master below.` }) : null,
    checkbox('Snap edges to whole CSS pixels', () => o.snap, (v) => { o.snap = v }, notify),
    slider('Fold gap (U face to strips) × gap', () => o.foldGap, (v) => { o.foldGap = v }, notify, { min: 0, max: 4, step: 0.05, named: [['1×', 1], ['2×', 2]] })
  ))

  sections.push(section('Plate', open, ...plateControls('Draw a plate (cube body)', () => o.plate, (p) => { o.plate = p }, notify)))

  // Sticker shape.
  sections.push(section('Sticker shape', open,
    slider('Corner radius', () => o.radius, (v) => { o.radius = v }, notify, { min: 0, max: 0.5, step: 0.005, unit: 'sticker', named: [['0 (square)', 0], ['0.04', 0.04], ['0.06', 0.06], ['0.1 (today)', 0.1], ['0.2', 0.2], ['0.3', 0.3], ['0.5 (circle)', 0.5]] }),
    checkbox('Squircle corners', () => o.squircle, (v) => { o.squircle = v }, notify),
    checkbox('Radius scales with render size (off: fixed CSS px)', () => o.radiusScales, (v) => { o.radiusScales = v }, notify, 'rebuild'),
    !o.radiusScales ? slider('Corner radius', () => o.radiusPx, (v) => { o.radiusPx = v }, notify, { min: 0, max: 30, step: 0.25, unit: 'CSS px' }) : null
  ))

  // Strips.
  const stripShape = o.strip.shape
  sections.push(section('Strips', open,
    slider('Depth', () => o.strip.depth, (v) => { o.strip.depth = v }, notify, { min: 0, max: 1, step: 0.005, unit: 'sticker', named: [['0.3', 0.3], ['0.4 (today)', 0.4], ['0.5', 0.5], ['0.6', 0.6], ['0.75', 0.75], ['1.0 (PLL ring)', 1]] }),
    select('Shape', () => stripShape, (v) => { o.strip.shape = v }, notify, [['flat', 'flat'], ['miter', 'mitered'], ['persp', 'perspective taper']], 'rebuild'),
    stripShape === 'persp' ? slider('Taper', () => o.strip.taper, (v) => { o.strip.taper = v }, notify, { min: 0, max: 1, step: 0.005 }) : null,
    slider('Detached offset', () => o.strip.offset, (v) => { o.strip.offset = v }, notify, { min: -0.1, max: 0.4, step: 0.005, unit: 'sticker', named: [['attached', 0], ['0.1', 0.1], ['0.12', 0.12]] }),
    checkbox('Strips have their own gap', () => o.strip.gap !== null, (v) => { o.strip.gap = v ? 0.03 : null }, notify, 'rebuild'),
    o.strip.gap !== null ? slider('Strip gap', () => o.strip.gap ?? 0, (v) => { o.strip.gap = v }, notify, { min: 0, max: 0.3, step: 0.005 }) : null,
    checkbox('Strips have their own stroke', () => o.strip.stroke !== null, (v) => { o.strip.stroke = v ? { w: 0.054, color: '#000000' } : null }, notify, 'rebuild'),
    ...(o.strip.stroke !== null ? strokeControls('Strip stroke', () => o.strip.stroke ?? { w: 0.054, color: '#000000' }, (s) => { o.strip.stroke = s }, notify) : []),
    h('h3', { text: 'Per set' }),
    h('p', { class: 'hint', text: 'Depth overrides for each set (blank uses the depth above), and side marks only where yellow faces out (as for OLL).' }),
    h('div', { class: 'perset' }, ...SET_IDS.map((id: SetId) => {
      const per = o.perSet[id]
      const depth = h('input', { type: 'number', min: 0, max: 1, step: 0.05, value: per?.depth ?? '', 'aria-label': `${id} strip depth`, class: 'num' })
      depth.addEventListener('change', () => {
        const v = depth.value === '' ? undefined : Number(depth.value)
        const next = { ...o.perSet[id] }
        if (v === undefined || !Number.isFinite(v)) delete next.depth; else next.depth = Math.min(1, Math.max(0, v))
        if (Object.keys(next).length === 0) delete o.perSet[id]; else o.perSet[id] = next
        notify('change')
      })
      const hide = h('input', { type: 'checkbox', 'aria-label': `${id}: yellow side marks only` })
      hide.checked = per?.hideMasked === true
      hide.addEventListener('change', () => {
        const next = { ...o.perSet[id] }
        if (hide.checked) next.hideMasked = true; else delete next.hideMasked
        if (Object.keys(next).length === 0) delete o.perSet[id]; else o.perSet[id] = next
        notify('change')
      })
      return h('div', { class: 'perset-row' }, h('span', { text: id }), depth, hide, h('span', { class: 'hint', text: 'marks only' }))
    })),
    slider('Footprint of hidden strip positions', () => o.strip.footprint, (v) => { o.strip.footprint = v }, notify, { min: 0, max: 0.6, step: 0.01, named: [['none', 0], ['faint', 0.15]] })
  ))

  // Highlight.
  sections.push(section('Highlight', open,
    checkbox('Dim every sticker except a chosen set', () => o.highlight !== null, (v) => { o.highlight = v ? { keys: [], amount: 0.75 } : null }, notify, 'rebuild'),
    ...(o.highlight !== null
      ? [
          slider('Dim toward the mask by', () => o.highlight?.amount ?? 0, (v) => { if (o.highlight !== null) o.highlight.amount = v }, notify, { min: 0, max: 1, step: 0.01 }),
          namedValues('Preset', [['Two adjacent sides (F and R)', ['F', 'R']], ['None', []]], (faces) => {
            if (o.highlight !== null) o.highlight.keys = faces.flatMap((f) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => `${f}${r},${c}`)))
          }, notify),
          stickerPicker(o, notify)
        ]
      : [])
  ))

  // Frame and surfaces.
  sections.push(section('Frame and surfaces', open,
    checkbox('Silhouette outline', () => o.outline !== null, (v) => { o.outline = v ? { w: 0.04, pad: 0.07, radius: 0.15, color: { light: '#1c1c1c', dark: 'oklch(72% 0 0)' } } : null }, notify, 'rebuild'),
    namedValues('Outline preset', [
      ['Silhouette (O1)', { w: 0.04, pad: 0.07, radius: 0.15, color: { light: '#1c1c1c', dark: 'oklch(72% 0 0)' } }],
      ['Gray silhouette (O3)', { w: 0.04, pad: 0.07, radius: 0.15, color: { light: 'oklch(45% 0 0)', dark: 'oklch(72% 0 0)' } }],
      ['Dark-mode rim (O4)', { w: 0.03, pad: 0.055, radius: 0.17, color: { light: 'oklch(0% 0 0 / 0)', dark: 'oklch(55% 0 0)' } }]
    ], (v) => { o.outline = v }, notify),
    ...(o.outline !== null
      ? [
          slider('Outline width', () => o.outline?.w ?? 0, (v) => { if (o.outline !== null) o.outline.w = v }, notify, { min: 0, max: 0.2, step: 0.005 }),
          themedField('Outline color', () => o.outline?.color ?? '#000000', (v) => { if (o.outline !== null) o.outline.color = v }, notify),
          slider('Outline padding', () => o.outline?.pad ?? 0, (v) => { if (o.outline !== null) o.outline.pad = v }, notify, { min: 0, max: 0.4, step: 0.005 }),
          slider('Outline radius', () => o.outline?.radius ?? 0, (v) => { if (o.outline !== null) o.outline.radius = v }, notify, { min: 0, max: 0.6, step: 0.005 })
        ]
      : []),
    checkbox('Mid-gray stage around the plate', () => o.stage !== null, (v) => { o.stage = v ? { color: 'oklch(57.5% 0 0)', pad: 0.12, radius: 0.22 } : null }, notify, 'rebuild'),
    ...(o.stage !== null
      ? [
          namedValues('Stage color', [['oklch(57.5% 0 0)', 'oklch(57.5% 0 0)'], ['#7a7a7a (Q7, X8)', '#7a7a7a'], ['#797979 (I1)', '#797979']], (v) => { if (o.stage !== null) o.stage.color = v }, notify),
          themedField('Stage color', () => o.stage?.color ?? '#7a7a7a', (v) => { if (o.stage !== null) o.stage.color = v }, notify),
          slider('Stage padding', () => o.stage?.pad ?? 0, (v) => { if (o.stage !== null) o.stage.pad = v }, notify, { min: 0, max: 0.5, step: 0.005 }),
          slider('Stage radius', () => o.stage?.radius ?? 0, (v) => { if (o.stage !== null) o.stage.radius = v }, notify, { min: 0, max: 0.8, step: 0.005 })
        ]
      : []),
    slider('Margin', () => o.margin, (v) => { o.margin = v }, notify, { min: 0, max: 0.5, step: 0.005, unit: 'sticker' }),
    select('Diagram sits on', () => o.background, (v) => { o.background = v }, notify, [['card', 'the card'], ['page', 'the page']]),
    namedValues('Surfaces', [['Today’s page and card', SURFACES.today], ['97% off-white card', SURFACES.offWhite]], (s) => { o.surfaces = structuredClone(s) }, notify),
    ...(['light', 'dark'] as const).flatMap((t) => (['page', 'card'] as const).map((k) => colorField(`${t === 'light' ? 'Light' : 'Dark'} ${k}`, () => o.surfaces[t][k], (v) => { o.surfaces[t][k] = v }, notify)))
  ))

  sections.push(section('Accent', open,
    namedValues('Accent', ACCENTS.map((a): [string, Themed] => [a.name, a.value]), (v) => { o.accent = v }, notify),
    themedField('Accent', () => o.accent, (v) => { o.accent = v }, notify)
  ))

  sections.push(section('Diagram adjustments', open,
    slider('Brightness', () => o.adjust.brightness, (v) => { o.adjust.brightness = v }, notify, { min: 20, max: 140, step: 1, unit: '%' }),
    slider('Contrast', () => o.adjust.contrast, (v) => { o.adjust.contrast = v }, notify, { min: 40, max: 200, step: 1, unit: '%' }),
    slider('Hue', () => o.adjust.hue, (v) => { o.adjust.hue = v }, notify, { min: -180, max: 180, step: 1, unit: '°' })
  ))

  sections.push(section('Size and rendering', open,
    slider('Size', () => o.size, (v) => { o.size = v }, notify, { min: 32, max: 360, step: 1, unit: 'px', named: SIZES.map((s): [string, number] => [`${s}`, s]) }),
    select('Stickers drawn as', () => o.element, (v) => { o.element = v }, notify, [['auto', 'auto (rect when it can be, like today)'], ['rect', '<rect> where possible'], ['path', '<path>']]),
    select('shape-rendering', () => o.shapeRendering, (v) => { o.shapeRendering = v }, notify, [['auto', 'auto'], ['geometricPrecision', 'geometricPrecision'], ['crispEdges', 'crispEdges']])
  ))

  // The three-quarter view's own values.
  const f = o.full
  sections.push(section('Three-quarter view (F2L)', open,
    h('p', { class: 'hint', text: 'Unchecked values follow the plan view, scaled to the three-quarter geometry (24 units per sticker). Strip options don’t apply here.' }),
    checkbox('Own separator', () => f.sep !== undefined, (v) => { if (v) f.sep = o.sep; else delete f.sep }, notify, 'rebuild'),
    f.sep !== undefined ? select('Separator kind (3/4)', () => f.sep ?? o.sep, (v) => { f.sep = v }, notify, [['stroke', 'stroke'], ['gap', 'gap'], ['butt', 'butted'], ['merge', 'merged'], ['hairline', 'hairline'], ['join', 'join but divide']]) : null,
    checkbox('Own gap', () => f.gap !== undefined, (v) => { if (v) f.gap = o.gap; else delete f.gap }, notify, 'rebuild'),
    f.gap !== undefined ? slider('Gap (3/4)', () => f.gap ?? 0, (v) => { f.gap = v }, notify, { min: 0, max: 0.3, step: 0.005, unit: 'sticker' }) : null,
    checkbox('Own stroke', () => f.stroke !== undefined, (v) => { if (v) f.stroke = { ...o.stroke }; else delete f.stroke }, notify, 'rebuild'),
    ...(f.stroke !== undefined ? strokeControls('Stroke (3/4)', () => f.stroke ?? o.stroke, (s) => { f.stroke = s }, notify) : []),
    checkbox('Own corner radius', () => f.radius !== undefined, (v) => { if (v) f.radius = o.radius; else delete f.radius }, notify, 'rebuild'),
    f.radius !== undefined ? slider('Corner radius (3/4)', () => f.radius ?? 0, (v) => { f.radius = v }, notify, { min: 0, max: 0.5, step: 0.005 }) : null,
    checkbox('Own plate', () => f.plate !== undefined, (v) => { if (v) f.plate = o.plate === null ? null : { ...o.plate }; else delete f.plate }, notify, 'rebuild'),
    ...(f.plate !== undefined ? plateControls('Plate (3/4)', () => f.plate ?? null, (p) => { f.plate = p }, notify) : [])
  ))

  return sections
}
