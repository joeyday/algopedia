import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyzer'
import { aufVariants, caseKeyFromVariants } from '../src/lib/analyzer/cases'
import { NO_MASK, renderDiagram, stickerKeys } from '../src/lib/analyzer/diagram'
import { ALG_SETS, SET_ID, type AlgSetDefinition } from '../src/lib/analyzer/sets'
import type { CubeState } from '../src/lib/analyzer/types'
import { mul3, toGam, toLin, type Vec3 } from '../src/lib/diagram-engine/color'
import { machadoMatrix, simulateSrgb } from '../src/lib/diagram-engine/cvd'
import { FORMAT_VERSION, PALETTES, PRESETS, parseConfiguration, presetOptions, todayOptions, type DiagramOptions, type PaletteId, type SetId } from '../src/lib/diagram-engine/options'
import { render } from '../src/lib/diagram-engine/render'
import { computeStats, weakestOnPlate } from '../src/lib/diagram-engine/stats'
import { MIXED, curatedSample, setCases } from '../src/lib/server/diagram-lab'
import { useTestCaseIds } from './case-registry'

useTestCaseIds()

async function stateOf (alg: string): Promise<CubeState> {
  const r = await analyze(alg)
  if (!r.ok) throw new Error(`${alg}: ${r.error}`)
  return r.analysis.caseState
}
const setOf = (id: string): AlgSetDefinition => {
  const s = ALG_SETS.find((x) => x.id === id)
  if (s === undefined) throw new Error(`No set ${id}`)
  return s
}

/** F2L's cases come from the database on the page, by the ids they were stored under; with none, a case's key stands in for its id. */
async function f2lCases (set: AlgSetDefinition): Promise<Array<{ state: CubeState, id: string }>> {
  return (await Promise.all(F2L_ALGS.map(stateOf))).map((state) => ({ state, id: caseKeyFromVariants(aufVariants(state), set.mask).key }))
}

// F2L cases come from the database on the page; these algs stand in for it.
const F2L_ALGS = [
  'R U R′', 'R′ U′ R', 'F′ U F', 'U R U′ R′', 'F′ U′ F', 'U′ R U R′ U2 R U′ R′', 'U F′ U′ F U2 F′ U F', 'U′ R U2 R′ U2 R U′ R′',
  'U F′ U2 F U2 F′ U F', 'U′ R U′ R′ U F′ U′ F', 'U′ R U R′ U R U R′', 'R U′ R′ U R U′ R′ U2 R U′ R′', 'R U2 R′ U′ R U R′',
  'F′ U2 F U F′ U′ F', 'R U′ R′ U R U′ R′', 'R2 U2 F R2 F′ U2 R′ U R′'
]

// ---- Today's renderer, shape by shape ----

interface Shape { tag: string, fill: string, nums: number[], stroke: string, width: number }
/** The shapes an SVG draws, with their stroke whether it sits on the shape or on a group around it. */
function shapes (svg: string): { viewBox: string, shapes: Shape[] } {
  const attrs = (s: string): Record<string, string> => Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1] ?? '', m[2] ?? '']))
  const group = attrs(/<g ([^>]*)>/.exec(svg)?.[1] ?? '')
  const out = [...svg.matchAll(/<(rect|polygon)\s([^>]*)\/>/g)].map((m): Shape => {
    const a = { ...group, ...attrs(m[2] ?? '') }
    const nums = m[1] === 'rect'
      ? ['x', 'y', 'width', 'height', 'rx'].map((k) => Number(a[k] ?? 0))
      : (a.points ?? '').split(/[\s,]+/).map(Number)
    return { tag: m[1] ?? '', fill: a.fill ?? '', nums, stroke: a.stroke ?? '', width: Number(a['stroke-width'] ?? 0) }
  })
  return { viewBox: /viewBox="([^"]*)"/.exec(svg)?.[1] ?? '', shapes: out }
}

/**
 * The same shapes, coordinates, fills and stroke. Order is ignored: today's
 * renderer emits stickers in facelet order and the engine face by face, and
 * with one stroke color and no overlapping fills the order draws the same.
 */
function expectSameDrawing (engine: string, today: string): void {
  const key = (s: Shape): string => `${s.tag} ${s.nums.map((n) => n.toFixed(2)).join(' ')}`
  const sorted = (x: { viewBox: string, shapes: Shape[] }): { viewBox: string, shapes: Shape[] } => ({ ...x, shapes: [...x.shapes].sort((p, q) => (key(p) < key(q) ? -1 : key(p) > key(q) ? 1 : 0)) })
  const a = sorted(shapes(engine)); const b = sorted(shapes(today))
  expect(a.viewBox.split(' ').map(Number)).toEqual(b.viewBox.split(' ').map(Number))
  expect(a.shapes.length).toBe(b.shapes.length)
  a.shapes.forEach((s, i) => {
    const t = b.shapes[i]
    expect(s.tag).toBe(t?.tag)
    expect(s.fill).toBe(t?.fill)
    expect(s.stroke).toBe(t?.stroke)
    expect(s.width).toBeCloseTo(t?.width ?? NaN, 6)
    expect(s.nums.length).toBe(t?.nums.length)
    s.nums.forEach((n, k) => expect(Math.abs(n - (t?.nums[k] ?? NaN))).toBeLessThan(0.0011))
  })
}

describe('diagram engine: Today preset', () => {
  const today = todayOptions()
  const check = (set: AlgSetDefinition | null, state: CubeState, view: 'full' | 'last-layer'): void => {
    const mask = set?.mask ?? NO_MASK
    const engine = render({ stickers: stickerKeys(state, mask), view, set: (set?.name as SetId | undefined) ?? null, label: 'x' }, today).svg
    expectSameDrawing(engine, renderDiagram(state, mask, view, 'x'))
  }

  it.each(ALG_SETS.filter((s) => s.space !== null).map((s) => s.id))('draws every %s case as renderDiagram() does', (id) => {
    const set = setOf(id)
    for (const c of setCases(set)) check(set, c.rep, set.view)
  })

  it('draws the F2L cases as renderDiagram() does', async () => {
    const set = setOf(SET_ID.F2L)
    const raws = setCases(set, await f2lCases(set))
    expect(raws.length).toBeGreaterThan(9)
    for (const c of raws) check(set, c.rep, 'full')
  })

  it('draws the Mixed sample as renderDiagram() does', async () => {
    for (const m of MIXED) {
      const set = m.set !== null ? setOf(SET_ID[m.set]) : null
      check(set, await stateOf(m.alg), set?.view ?? 'full')
    }
  })
})

describe('diagram engine: samples', () => {
  it.each(ALG_SETS.filter((s) => s.space !== null).map((s) => s.id))('%s has a curated sample of nine, or every case', async (id) => {
    const set = setOf(id)
    const raws = setCases(set)
    const { ids } = await curatedSample(set, raws)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.length).toBe(Math.min(9, raws.length))
  })

  it('pairs F2L cases with their left-right mirrors', async () => {
    const set = setOf(SET_ID.F2L)
    const raws = setCases(set, await f2lCases(set))
    const { ids } = await curatedSample(set, raws)
    const caseOf = async (alg: string): Promise<string | undefined> => (await analyze(alg).then((r) => (r.ok ? r.analysis.sets.find((s) => s.id === SET_ID.F2L)?.caseKey : undefined)))
    // R U R′ inserts a pair from the right; F′ U′ F is its mirror, from the front.
    const pair = [await caseOf('R U R′'), await caseOf('F′ U′ F')]
    const at = ids.indexOf(pair[0] ?? '')
    expect(at).toBeGreaterThanOrEqual(0)
    expect(at).toBeLessThan(6)
    expect(ids[at % 2 === 0 ? at + 1 : at - 1]).toBe(pair[1])
  })
})

describe('diagram engine: color vision simulation', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/cvd-daltonlens.json', import.meta.url), 'utf8')) as { colors: Vec3[], expected: Record<string, Vec3[]> }
  const to255 = (rgb: Vec3): Vec3 => rgb.map((v) => Math.round(v * 255)) as Vec3

  it.each(['brettel-protan', 'brettel-deutan', 'brettel-tritan', 'vienot-protan', 'vienot-deutan'] as const)('%s matches libDaltonLens within 1/255', (condition) => {
    fixture.colors.forEach((c, i) => {
      const got = to255(simulateSrgb(c.map((v) => v / 255) as Vec3, condition))
      const want = fixture.expected[condition]?.[i] ?? [NaN, NaN, NaN]
      got.forEach((v, k) => expect(Math.abs(v - (want[k] ?? NaN)), `${condition} ${c.join(',')}`).toBeLessThanOrEqual(1))
    })
  })

  const machado = Object.keys(fixture.expected).filter((k) => k.startsWith('machado-'))
  it.each(machado)('%s matches DaltonLens-Python within 1/255', (key) => {
    const [, deficiency, severity] = key.split('-') as [string, 'protan' | 'deutan' | 'tritan', string]
    const m = machadoMatrix(deficiency, Number(severity))
    fixture.colors.forEach((c, i) => {
      const lin = mul3(m, c.map((v) => toLin(v / 255)) as Vec3).map((v) => Math.min(1, Math.max(0, v)))
      const got = to255(lin.map(toGam) as Vec3)
      const want = fixture.expected[key]?.[i] ?? [NaN, NaN, NaN]
      got.forEach((v, k) => expect(Math.abs(v - (want[k] ?? NaN)), `${key} ${c.join(',')}`).toBeLessThanOrEqual(1))
    })
  })

  it('names conditions consistently with the matrices', () => {
    const c: Vec3 = [0.2, 0.6, 0.3]
    expect(simulateSrgb(c, 'protanomaly', 0.6)).toEqual(simulateSrgb(c, 'protanomaly', 0.6))
    const viaMatrix = mul3(machadoMatrix('deutan', 1), c.map(toLin) as Vec3).map((v) => toGam(Math.min(1, Math.max(0, v))))
    simulateSrgb(c, 'machado-deutan').forEach((v, k) => expect(v).toBeCloseTo(viaMatrix[k] ?? NaN, 9))
  })
})

describe('diagram engine: stats match the research report', () => {
  // The report's table: J (64-px strip / top sticker), normal vision (strip / top),
  // the weakest sticker on the plate, and the weakest name.
  const cases: Array<[PaletteId, string, [number, number], [number, number], [string, number], [string, number, number]]> = [
    ['today', '#0b0b0b', [0.74, 1.39], [1.84, 3.63], ['blue', 2.32], ['red', 0.58, 0.47]],
    ['I1', '#141414', [1.14, 2.06], [1.36, 2.60], ['blue', 3.28], ['red', 0.70, 0.61]],
    ['I2', '#060606', [1.08, 1.93], [2.00, 4.37], ['green', 3.61], ['red', 0.70, 0.63]],
    ['I3', '#000000', [1.18, 2.24], [1.66, 3.12], ['blue', 3.04], ['green', 0.78, 0.60]],
    ['C', '#0b0b0b', [1.03, 1.94], [1.65, 3.49], ['green', 3.75], ['orange', 0.57, 0.45]]
  ]
  const design = (id: PaletteId, plate: string): DiagramOptions => {
    const o = todayOptions()
    o.palette = { ...PALETTES[id].colors }
    o.mask = PALETTES[id].mask
    o.maskRole = PALETTES[id].hole === true ? 'hole' : 'tile'
    o.sep = 'gap'
    o.plate = { color: plate, radius: 0.15, pad: 0.04, cover: 'all' }
    return o
  }
  const r2 = (x: number): number => Math.round(x * 100) / 100

  it.each(cases)('%s', (id, plate, J, normal, [weakRole, weak], [nameRole, family, term]) => {
    const o = design(id, plate)
    const s = computeStats(o, { sticker: 13.92, strip: 4.32 })
    expect([r2(s.J.strip), r2(s.J.top)]).toEqual(J)
    const n = s.conditions[0]
    expect([r2(n?.worst.strip.strip ?? NaN), r2(n?.worst.top.top ?? NaN)]).toEqual(normal)
    const w = weakestOnPlate(o, plate)
    expect([w.role, r2(w.wcag)]).toEqual([weakRole, weak])
    const nm = s.naming.find((x) => x.role === nameRole)
    expect([r2(nm?.family ?? NaN), r2(nm?.term ?? NaN)]).toEqual([family, term])
  })

  it('scores today’s raw ΔEOK and accent as the report does', () => {
    const s = computeStats(todayOptions(), { sticker: 13.92, strip: 4.32 })
    expect(s.criteria.find((c) => c.id === 'C3')?.value).toContain('6.8 (P(Ma) G–O)')
    expect(r2(s.accent.min)).toBeCloseTo(5.1, 1)
    expect(s.accent.at).toContain('B')
  })
})

describe('diagram engine: presets and configurations', () => {
  it('loads every mockup row', () => {
    const ids = PRESETS.map((p) => p.id)
    for (const id of ['T0', 'VC', 'CJ', 'X1', 'X8', 'Q0', 'Q7', 'S0', 'S10', 'P0', 'P9', 'R0', 'R7', 'D0', 'D7', 'M0', 'M5', 'O0', 'O4', 'K0', 'K7', 'B1', 'B6']) expect(ids).toContain(id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it.each(PRESETS.map((p) => p.id))('%s round-trips through JSON', (id) => {
    const p = PRESETS.find((x) => x.id === id)
    if (p === undefined) throw new Error(id)
    const c = { version: FORMAT_VERSION, name: `${p.id} ${p.name}`, options: presetOptions(p) }
    const text = JSON.stringify(c)
    expect(JSON.stringify(parseConfiguration(JSON.parse(text)))).toBe(text)
  })

  it('rejects unknown and invalid fields by name', () => {
    const good = { version: FORMAT_VERSION, name: 'Row', options: todayOptions() }
    const bad = (f: (c: Record<string, any>) => void): () => unknown => () => { const c = structuredClone(good) as Record<string, any>; f(c); return parseConfiguration(c) }
    expect(bad((c) => { c.version = 99 })).toThrow(/^version/)
    expect(bad((c) => { c.options.strip.depth = 3 })).toThrow(/options\.strip\.depth: should be from 0 to 1/)
    expect(bad((c) => { c.options.sparkle = true })).toThrow(/options\.sparkle: is not a known field/)
    expect(bad((c) => { c.options.palette.U = 'yellowish' })).toThrow(/options\.palette\.U/)
    expect(bad((c) => { delete c.options.mask })).toThrow(/options\.mask: is missing/)
    expect(bad((c) => { c.options.perSet = { XYZ: {} } })).toThrow(/options\.perSet\.XYZ: is not a known set/)
    expect(bad((c) => { c.name = '' })).toThrow(/^name/)
  })
})
