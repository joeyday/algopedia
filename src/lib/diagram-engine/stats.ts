// The #48 research's computed checks (C1–C7 and C10), for one design's
// options. Ported from its round-2 evaluator (audit/round2/r2lib.mjs and
// 14_systems.mjs); pass marks are from the report's table. C8 and C9 are
// measured from rendered pixels, so the lab measures them in the browser and
// passes them in.
//
// Everything is scored on the 8-bit sRGB colors that would ship. Size-scaled
// differences are Szafir 2018's point model (50% JND, CIELAB D65), with Stone,
// Szafir & Setlur 2014 as a cross-check: a value of 1 means half of observers
// would see the difference.

import Color from 'colorjs.io'
import { environment, toCam16 } from 'colorjs.io/src/spaces/cam16.js'
import { inGamut, linOf, linToLabD65, linToOklab, linToOklch, luminance, p3Raise, parseColor, shippedLin, wcagRatio, type Vec3 } from './color'
import { CONDITIONS, OBJECTIVE_CONDITIONS, REPORTED_CONDITIONS, conditionAbbr, simulateLin, type Condition } from './cvd'
import { nameProbability, describeName, type BasicName } from './naming'
import { isThemed, tok, type DiagramOptions, type Face, type Theme, type Themed } from './options'

// ---- Size-scaled thresholds ----

/** Degrees of visual angle per CSS px (the CSS reference pixel: 1/96 inch at 28 inches). */
export const DEG_PER_PX = 2 * Math.atan(1 / 96 / (2 * 28)) * 180 / Math.PI
/** The research's 64-px marks: today's top sticker (0.87 × 16 px) and strip (0.27 × 16 px). */
export const MARKS_64 = { sticker: 0.87 * 16, strip: 0.27 * 16 }
const ndSzafir = (deg: number): Vec3 => [5.095 + 0.80 / deg, 5.089 + 2.69 / deg, 6.786 + 3.20 / deg]
const ndStone = (deg: number): Vec3 => [5.079 + 0.751 / deg, 5.339 + 1.541 / deg, 5.349 + 2.871 / deg]
const scaled = (a: Vec3, b: Vec3, nd: Vec3): number => Math.hypot((a[0] - b[0]) / nd[0], (a[1] - b[1]) / nd[1], (a[2] - b[2]) / nd[2])

// ---- Roles ----

export type Role = 'yellow' | 'white' | 'green' | 'blue' | 'orange' | 'red' | 'mask'
export const ROLES: readonly Role[] = ['yellow', 'white', 'green', 'blue', 'orange', 'red', 'mask']
const CHROMATIC: readonly Role[] = ['yellow', 'green', 'blue', 'orange', 'red']
const FACE_OF: Record<Exclude<Role, 'mask'>, Face> = { yellow: 'U', white: 'D', green: 'F', blue: 'B', orange: 'R', red: 'L' }
export const ABBR: Record<Role, string> = { yellow: 'Y', white: 'W', green: 'G', blue: 'B', orange: 'O', red: 'R', mask: 'M' }
const PAIRS: Array<[Role, Role]> = ROLES.flatMap((a, i) => ROLES.slice(i + 1).map((b): [Role, Role] => [a, b]))
const pairName = ([a, b]: [Role, Role]): string => `${ABBR[a]}–${ABBR[b]}`

/** The colors of a design, by role, for a theme. */
export function roleColors (o: DiagramOptions, theme: Theme): Record<Role, string> {
  return {
    yellow: o.palette[FACE_OF.yellow],
    white: o.palette[FACE_OF.white],
    green: o.palette[FACE_OF.green],
    blue: o.palette[FACE_OF.blue],
    orange: o.palette[FACE_OF.orange],
    red: o.palette[FACE_OF.red],
    mask: tok(o.mask, theme)
  }
}

// ---- Discrimination ----

export interface PairStat { pair: string, strip: number, top: number, stoneStrip: number, stoneTop: number, own: { strip: number, top: number }, dEOK: number }
export interface ConditionStat {
  condition: Condition
  abbr: string
  pairs: PairStat[]
  /** The worst pair on each measure. */
  worst: { strip: PairStat, top: PairStat, stoneStrip: PairStat, stoneTop: PairStat, ownStrip: PairStat, ownTop: PairStat, dEOK: PairStat }
  /** |ΔL*| between the mask and each sticker. */
  maskDL: Array<[Role, number]>
}

function discrimination (colors: Record<Role, string>, ownPx: { sticker: number, strip: number }): ConditionStat[] {
  const lins = ROLES.map((r) => shippedLin(colors[r]))
  const nd = {
    szafir: { sticker: ndSzafir(MARKS_64.sticker * DEG_PER_PX), strip: ndSzafir(MARKS_64.strip * DEG_PER_PX) },
    stone: { sticker: ndStone(MARKS_64.sticker * DEG_PER_PX), strip: ndStone(MARKS_64.strip * DEG_PER_PX) },
    own: { sticker: ndSzafir(Math.max(0.1, ownPx.sticker) * DEG_PER_PX), strip: ndSzafir(Math.max(0.1, ownPx.strip) * DEG_PER_PX) }
  }
  return CONDITIONS.map(({ id }) => {
    const sim = lins.map((l) => simulateLin(l, id, 0.6))
    const lab = sim.map(linToLabD65)
    const ok = sim.map(linToOklab)
    const pairs = PAIRS.map((p): PairStat => {
      const i = ROLES.indexOf(p[0]); const j = ROLES.indexOf(p[1])
      const a = lab[i] ?? [0, 0, 0]; const b = lab[j] ?? [0, 0, 0]
      const oa = ok[i] ?? [0, 0, 0]; const ob = ok[j] ?? [0, 0, 0]
      return {
        pair: pairName(p),
        strip: scaled(a, b, nd.szafir.strip),
        top: scaled(a, b, nd.szafir.sticker),
        stoneStrip: scaled(a, b, nd.stone.strip),
        stoneTop: scaled(a, b, nd.stone.sticker),
        own: { strip: scaled(a, b, nd.own.strip), top: scaled(a, b, nd.own.sticker) },
        dEOK: 100 * Math.hypot(oa[0] - ob[0], oa[1] - ob[1], oa[2] - ob[2])
      }
    })
    const min = (f: (p: PairStat) => number): PairStat => pairs.reduce((x, p) => (f(p) < f(x) ? p : x))
    const maskL = lab[6]?.[0] ?? 0
    return {
      condition: id,
      abbr: conditionAbbr(id),
      pairs,
      worst: {
        strip: min((p) => p.strip),
        top: min((p) => p.top),
        stoneStrip: min((p) => p.stoneStrip),
        stoneTop: min((p) => p.stoneTop),
        ownStrip: min((p) => p.own.strip),
        ownTop: min((p) => p.own.top),
        dEOK: min((p) => p.dEOK)
      },
      maskDL: ROLES.slice(0, 6).map((r, k): [Role, number] => [r, Math.abs((lab[k]?.[0] ?? 0) - maskL)])
    }
  })
}

// ---- Contrast ----

const Y = (css: string): number => luminance(shippedLin(css))
/** WCAG 2.x contrast of two CSS colors as shipped. */
export const wcag = (a: string, b: string): number => wcagRatio(Y(a), Y(b))
/** APCA (0.0.98G, via colorjs.io) of a foreground on a background, as |Lc|. */
export function apca (background: string, foreground: string): number {
  return Math.abs(Color.contrastAPCA(new Color(background).to('srgb').toGamut(), new Color(foreground).to('srgb').toGamut()))
}
const alpha = (css: string): number => parseColor(css)?.a ?? 1

export interface Touch { theme: Theme, what: string, color: string }
export interface ContrastStat { theme: Theme, sticker: Role, against: string, color: string, wcag: number, apca: number }

/** What each sticker touches, besides other stickers, in a theme. */
export function touches (o: DiagramOptions, theme: Theme): Touch[] {
  const s = o.surfaces[theme]
  const surfaces: Touch[] = [{ theme, what: 'page', color: s.page }, { theme, what: 'card', color: s.card }]
  if (o.sep === 'stroke' && o.stroke.w > 0) return [{ theme, what: 'stroke', color: tok(o.stroke.color, theme) }]
  if (o.sep === 'hairline') {
    const out = [{ theme, what: 'hairline', color: tok(o.hair.color, theme) }]
    if (o.hair.edge !== null) out.push({ theme, what: 'hairline band', color: tok(o.hair.edge.color, theme) })
    return out
  }
  if (o.plate !== null) {
    const plate = { theme, what: 'plate', color: tok(o.plate.color, theme) }
    return o.plate.cover === 'U' ? [plate, ...surfaces] : [plate]
  }
  if (o.sep === 'butt') return []
  return surfaces
}

// ---- The whole report ----

export interface Measured {
  /** Worst separator contrast as a fraction of its nominal value (C8), or null when there's no separator. */
  separatorRatio: number | null
  /** Strongest seam inside merged or butted runs (C8), or null when there are none. */
  seam: number | null
  /** Strip stickers' solid depth (px) and area (px²), and the top sticker's area, at 64 px and 1× (C9). */
  stripDepth: number
  stripArea: number
  topArea: number
}

export interface Criterion { id: string, label: string, value: string, pass: boolean | null, note?: string }

export interface Stats {
  theme: Theme
  colors: Record<Role, string>
  conditions: ConditionStat[]
  /** Headline: the worst size-scaled difference on a 64-px strip over the objective conditions. */
  J: { strip: number, stripAt: string, top: number, topAt: string, stoneStrip: number, own: { strip: number, top: number }, ownPx: { sticker: number, strip: number } }
  contrast: ContrastStat[]
  touchesStickers: Array<{ pair: string, wcag: number }>
  edge: Array<{ theme: Theme, element: string, page: number, card: number, apcaPage: number, apcaCard: number }>
  naming: Array<{ role: Role, family: number, term: number, top: string, terms: Array<[string, number]> }>
  maskGrey: number
  maskVsPlate: number | null
  ladder: Array<{ name: string, L: number }>
  cam16: Array<{ name: string, J: number }>
  theming: Array<{ what: string, ok: boolean, detail: string }>
  accent: { min: number, at: string }
  criteria: Criterion[]
}

const f2 = (x: number): string => (Number.isFinite(x) ? x.toFixed(2) : '—')
const f1 = (x: number): string => (Number.isFinite(x) ? x.toFixed(1) : '—')

const WHITE_XYZ = (() => { const [x, y, z] = new Color('srgb', [1, 1, 1]).to('xyz-d65').coords; return [100 * (x ?? 0), 100 * (y ?? 0), 100 * (z ?? 0)] as [number, number, number] })()
/** CAM16 J under a dark surround on a near-black background (the research's dark-page condition). */
const DARK_ENV = environment(WHITE_XYZ, 200 / 25, 1, 'dark', false)
function cam16J (css: string): number {
  const [x, y, z] = new Color('srgb-linear', shippedLin(css)).to('xyz-d65').coords
  return toCam16([100 * (x ?? 0), 100 * (y ?? 0), 100 * (z ?? 0)], DARK_ENV).J
}

/**
 * Every computed check for a design in a theme. `ownPx` is the size of a top
 * sticker and a strip's depth at the design's own size, in CSS px.
 */
export function computeStats (o: DiagramOptions, ownPx: { sticker: number, strip: number }, measured: Measured | null = null): Stats {
  const theme = o.theme
  const colors = roleColors(o, theme)
  const conditions = discrimination(colors, ownPx)
  const objective = conditions.filter((c) => OBJECTIVE_CONDITIONS.includes(c.condition))
  const simulated = objective.filter((c) => c.condition !== 'normal')
  const normal = conditions[0]
  if (normal === undefined) throw new Error('No normal-vision stats.')
  const worstOf = (cs: ConditionStat[], f: (c: ConditionStat) => number): ConditionStat => cs.reduce((x, c) => (f(c) < f(x) ? c : x))
  const jStrip = worstOf(objective, (c) => c.worst.strip.strip)
  const jTop = worstOf(objective, (c) => c.worst.top.top)
  const J = {
    strip: jStrip.worst.strip.strip,
    stripAt: `${jStrip.abbr} ${jStrip.worst.strip.pair}`,
    top: jTop.worst.top.top,
    topAt: `${jTop.abbr} ${jTop.worst.top.pair}`,
    stoneStrip: Math.min(...objective.map((c) => c.worst.stoneStrip.stoneStrip)),
    own: { strip: Math.min(...objective.map((c) => c.worst.ownStrip.own.strip)), top: Math.min(...objective.map((c) => c.worst.ownTop.own.top)) },
    ownPx
  }

  // Contrast against whatever each sticker touches, in both themes.
  const contrast: ContrastStat[] = []
  for (const t of ['light', 'dark'] as const) {
    const cs = roleColors(o, t)
    for (const touch of touches(o, t)) {
      if (alpha(touch.color) < 1) continue
      for (const r of ROLES) contrast.push({ theme: t, sticker: r, against: touch.what, color: touch.color, wcag: wcag(cs[r], touch.color), apca: apca(touch.color, cs[r]) })
    }
  }
  const touchesStickers = o.sep === 'butt' || o.sep === 'merge' || o.sep === 'join'
    ? PAIRS.filter(([a, b]) => a !== 'mask' && b !== 'mask').map((p) => ({ pair: pairName(p), wcag: wcag(colors[p[0]], colors[p[1]]) })).sort((a, b) => a.wcag - b.wcag)
    : []

  // The diagram's outermost element against page and card.
  const edge: Stats['edge'] = []
  for (const t of ['light', 'dark'] as const) {
    const s = o.surfaces[t]
    const outer: Array<[string, string]> = o.stage !== null
      ? [['stage', tok(o.stage.color, t)]]
      : o.outline !== null && alpha(tok(o.outline.color, t)) === 1
        ? [['outline', tok(o.outline.color, t)]]
        : o.plate !== null && o.plate.cover === 'all'
          ? [['plate', tok(o.plate.color, t)]]
          : ROLES.map((r): [string, string] => [ABBR[r], roleColors(o, t)[r]])
    const worst = outer.map(([name, c]) => ({ name, page: wcag(c, s.page), card: wcag(c, s.card), apcaPage: apca(s.page, c), apcaCard: apca(s.card, c) }))
      .reduce((x, e) => (Math.min(e.page, e.card) < Math.min(x.page, x.card) ? e : x))
    edge.push({ theme: t, element: worst.name, page: worst.page, card: worst.card, apcaPage: worst.apcaPage, apcaCard: worst.apcaCard })
  }

  // Naming (c3), on the shipped colors.
  const naming = (['yellow', 'white', 'green', 'blue', 'orange', 'red', 'mask'] as const).map((role) => {
    const lab = linToLabD65(shippedLin(colors[role]))
    const name: BasicName = role === 'mask' ? 'grey' : role
    const p = nameProbability(lab, name)
    const d = describeName(lab)
    return { role, family: p.family, term: p.term, top: d.family, terms: d.terms }
  })
  const maskGrey = naming.find((n) => n.role === 'mask')?.family ?? 0
  const plateColor = o.plate !== null ? tok(o.plate.color, theme) : null
  const maskVsPlate = plateColor !== null ? wcag(colors.mask, plateColor) : null

  // Ladders: OKLCH lightness of stickers, mask and plate; CAM16 J on a dark surround.
  const ladderItems: Array<[string, string]> = [...ROLES.map((r): [string, string] => [ABBR[r], colors[r]]), ...(plateColor !== null ? [['plate', plateColor] as [string, string]] : [])]
  const ladder = ladderItems.map(([name, c]) => ({ name, L: 100 * linToOklch(shippedLin(c))[0] })).sort((a, b) => a.L - b.L)
  const cam16 = ladderItems.map(([name, c]) => ({ name, J: cam16J(c) })).sort((a, b) => a.J - b.J)

  // Theme invariance, surface chroma and gamut (C7).
  const theming: Stats['theming'] = []
  const invariant = (what: string, v: Themed | null | undefined): void => {
    if (v === null || v === undefined) return
    const same = !isThemed(v) || v.light === v.dark
    theming.push({ what: `${what} same in both themes`, ok: same, detail: same ? tok(v, 'light') : `${v.light} / ${tok(v, 'dark')}` })
  }
  invariant('mask', o.mask)
  invariant('plate', o.plate?.color)
  if (o.sep === 'stroke') invariant('stroke', o.stroke.color)
  if (o.sep === 'hairline') invariant('hairline', o.hair.color)
  const chroma = (css: string): number => linToOklch(linOf(css))[1]
  const touching: Array<[string, Themed]> = [
    ...(o.plate !== null ? [['plate', o.plate.color] as [string, Themed]] : []),
    ...(o.stage !== null ? [['stage', o.stage.color] as [string, Themed]] : []),
    ...(o.sep === 'stroke' ? [['stroke', o.stroke.color] as [string, Themed]] : []),
    ...(o.sep === 'hairline' ? [['hairline', o.hair.color] as [string, Themed]] : [])
  ]
  for (const [what, v] of touching) {
    for (const t of ['light', 'dark'] as const) {
      const c = chroma(tok(v, t))
      theming.push({ what: `${what} (${t}) neutral`, ok: c < 0.002, detail: `C ${c.toFixed(3)}` })
    }
  }
  for (const t of ['light', 'dark'] as const) {
    for (const k of ['page', 'card'] as const) {
      const [, C, h] = linToOklch(linOf(o.surfaces[t][k]))
      const cool = C > 0.001 && h > 180 && h < 300
      theming.push({ what: `${t} ${k} C ≤ 0.005, not cool`, ok: C <= 0.005 + 1e-6 && !cool, detail: `C ${C.toFixed(3)}${C > 0.001 ? ` h ${h.toFixed(0)}` : ''}` })
    }
  }
  const all = [...ROLES.map((r) => colors[r]), ...touching.flatMap(([, v]) => [tok(v, 'light'), tok(v, 'dark')])]
  const outOfGamut = all.filter((c) => !inGamut(linOf(c)))
  theming.push({ what: 'every color in sRGB', ok: outOfGamut.length === 0, detail: outOfGamut.length === 0 ? 'yes' : outOfGamut.join(', ') })
  if (o.p3) {
    const drift = ROLES.slice(0, 6).map((r) => {
      const a = linToOklch(linOf(colors[r])); const b = linToOklch(linOf(p3Raise(colors[r])))
      return a[1] < 0.002 ? 0 : Math.max(Math.abs(a[0] - b[0]) * 100, Math.abs(((a[2] - b[2] + 540) % 360) - 180))
    })
    theming.push({ what: 'P3 keeps lightness and hue', ok: Math.max(...drift) < 0.5, detail: `worst drift ${Math.max(...drift).toFixed(2)}` })
  }

  // The accent's distance from every sticker under every condition, in both themes (C10).
  let accent = { min: Infinity, at: '' }
  for (const t of ['light', 'dark'] as const) {
    const a = tok(o.accent, t)
    for (const { id } of CONDITIONS) {
      const okA = linToOklab(simulateLin(shippedLin(a), id, 0.6))
      for (const r of ROLES.slice(0, 6)) {
        const okS = linToOklab(simulateLin(shippedLin(colors[r]), id, 0.6))
        const d = 100 * Math.hypot(okA[0] - okS[0], okA[1] - okS[1], okA[2] - okS[2])
        if (d < accent.min) accent = { min: d, at: `${t} ${conditionAbbr(id)} ${ABBR[r]}` }
      }
    }
  }

  // ---- Pass marks ----
  const hole = o.maskRole === 'hole'
  const cvdStrip = worstOf(simulated, (c) => c.worst.strip.strip)
  const cvdTop = worstOf(simulated, (c) => c.worst.top.top)
  const okObjective = worstOf(objective, (c) => c.worst.dEOK.dEOK)
  const okMachado = worstOf(conditions.filter((c) => REPORTED_CONDITIONS.includes(c.condition)), (c) => c.worst.dEOK.dEOK)
  const nameFail = naming.filter((n) => CHROMATIC.includes(n.role) && (n.family < 0.70 || n.term < 0.60))
  const maskOK = hole ? maskVsPlate !== null && maskVsPlate <= 1.3 : maskGrey >= 0.5
  const c5 = contrast.filter((c) => c.sticker !== 'mask').reduce<ContrastStat | null>((x, c) => (x === null || c.wcag < x.wcag ? c : x), null)
  const c5Value = o.sep === 'butt' ? (touchesStickers[0]?.wcag ?? Infinity) : (c5?.wcag ?? Infinity)
  const edgeMin = edge.reduce((x, e) => Math.min(x, e.page, e.card), Infinity)
  let maskDL = { v: Infinity, at: '' }
  for (const c of objective) for (const [r, d] of c.maskDL) if (d < maskDL.v) maskDL = { v: d, at: `${c.abbr} ${ABBR[r]}` }
  const criteria: Criterion[] = [
    { id: 'C1', label: 'Normal vision: top ≥ 3, strip ≥ 2 (64 px)', value: `${f2(normal.worst.top.top)} (${normal.worst.top.pair}) / ${f2(normal.worst.strip.strip)} (${normal.worst.strip.pair})`, pass: normal.worst.top.top >= 3 && normal.worst.strip.strip >= 2 },
    { id: 'C2', label: `Simulations: strip ≥ 1.0 (target: top ≥ ${hole ? '2.0' : '1.9'})`, value: `${f2(cvdStrip.worst.strip.strip)} (${cvdStrip.abbr} ${cvdStrip.worst.strip.pair}); top ${f2(cvdTop.worst.top.top)} (${cvdTop.abbr} ${cvdTop.worst.top.pair})`, pass: cvdStrip.worst.strip.strip >= 1, note: cvdTop.worst.top.top >= (hole ? 2 : 1.9) ? 'target met' : 'target missed' },
    { id: 'C3', label: 'Raw ΔEOK ≥ 9 (objective); Machado dichromacy ≥ 6.8', value: `${f1(okObjective.worst.dEOK.dEOK)} (${okObjective.abbr} ${okObjective.worst.dEOK.pair}); ${f1(okMachado.worst.dEOK.dEOK)} (${okMachado.abbr} ${okMachado.worst.dEOK.pair})`, pass: okObjective.worst.dEOK.dEOK >= 9 && okMachado.worst.dEOK.dEOK >= 6.8 },
    { id: 'C4', label: `Naming: P(family) ≥ 0.70, P(term) ≥ 0.60; mask ${hole ? 'hole ≤ 1.3:1 on the plate' : 'P(gray) ≥ 0.5'}`, value: `${nameFail.length === 0 ? 'all named' : nameFail.map((n) => `${ABBR[n.role]} ${f2(n.family)}/${f2(n.term)}`).join(', ')}; mask ${hole ? (maskVsPlate !== null ? `${f2(maskVsPlate)}:1` : 'no plate') : f2(maskGrey)}`, pass: nameFail.length === 0 && maskOK },
    { id: 'C5', label: 'Stickers ≥ 3:1 against what they touch (target: edge ≥ 3:1)', value: `${f2(c5Value)}${c5 !== null && o.sep !== 'butt' ? ` (${c5.theme} ${ABBR[c5.sticker]} on ${c5.against})` : o.sep === 'butt' ? ` (${touchesStickers[0]?.pair ?? ''})` : ''}; edge ${f2(edgeMin)}`, pass: c5Value >= 3, note: edgeMin >= 3 ? 'edge target met' : 'edge target missed' },
    { id: 'C6', label: 'Mask ≥ 13 L* from every sticker', value: `${f1(maskDL.v)} (${maskDL.at})`, pass: maskDL.v >= 13 },
    { id: 'C7', label: 'Theme invariance, neutral surfaces, gamut', value: theming.some((t) => !t.ok) ? theming.filter((t) => !t.ok).map((t) => t.what).join('; ') : 'all hold', pass: theming.every((t) => t.ok) },
    measured === null
      ? { id: 'C8', label: 'Separators within 5% of nominal; seams ≤ 1.05:1', value: 'measuring…', pass: null }
      : { id: 'C8', label: 'Separators within 5% of nominal; seams ≤ 1.05:1', value: `${measured.separatorRatio === null ? 'no separator' : `${(100 * measured.separatorRatio).toFixed(0)}% of nominal`}; ${measured.seam === null ? 'no seams' : `seam ${measured.seam.toFixed(2)}:1`}`, pass: (measured.separatorRatio === null || measured.separatorRatio >= 0.95) && (measured.seam === null || measured.seam <= 1.05) },
    measured === null
      ? { id: 'C9', label: 'Strips ≥ 6 px deep and ≥ 58.5 px²; top ≥ 144 px² (64 px, 1×)', value: 'measuring…', pass: null }
      : { id: 'C9', label: 'Strips ≥ 6 px deep and ≥ 58.5 px²; top ≥ 144 px² (64 px, 1×)', value: `${f1(measured.stripDepth)} px, ${f1(measured.stripArea)} px²; top ${f1(measured.topArea)} px²`, pass: measured.stripDepth >= 6 && measured.stripArea >= 1.5 * 39 && measured.topArea >= 144 },
    { id: 'C10', label: 'Accent ≥ 10 ΔEOK from every sticker', value: `${f1(accent.min)} (${accent.at})`, pass: accent.min >= 10 }
  ]

  return { theme, colors, conditions, J, contrast, touchesStickers, edge, naming, maskGrey, maskVsPlate, ladder, cam16, theming, accent, criteria }
}

/** The weakest sticker against a plate color (for comparing with the report's table). */
export function weakestOnPlate (o: DiagramOptions, plate: string): { role: Role, wcag: number } {
  const colors = roleColors(o, o.theme)
  return ROLES.slice(0, 6).map((role) => ({ role, wcag: wcag(colors[role], plate) })).reduce((x, c) => (c.wcag < x.wcag ? c : x))
}
