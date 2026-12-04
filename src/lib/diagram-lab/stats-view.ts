// A row's live stats: the headline worst case, a badge for each criterion and
// the tables behind them.
import { CONDITIONS } from '../diagram-engine/cvd'
import { ABBR, ROLES, type PairStat, type Stats } from '../diagram-engine/stats'
import { h } from './dom'

type Metric = 'strip' | 'top' | 'stoneStrip' | 'stoneTop' | 'ownStrip' | 'ownTop' | 'dEOK'
const METRICS: Array<[Metric, string]> = [
  ['strip', 'Szafir, 64-px strip'], ['top', 'Szafir, 64-px top sticker'], ['stoneStrip', 'Stone, 64-px strip'], ['stoneTop', 'Stone, 64-px top sticker'],
  ['ownStrip', 'Szafir, strip at this size'], ['ownTop', 'Szafir, top sticker at this size'], ['dEOK', 'ΔEOK × 100']
]
const value = (p: PairStat, m: Metric): number =>
  m === 'ownStrip' ? p.own.strip : m === 'ownTop' ? p.own.top : p[m]

const f = (x: number, d = 2): string => (Number.isFinite(x) ? x.toFixed(d) : '—')

function table (head: string[], rows: Array<Array<string | HTMLElement>>, cls = ''): HTMLTableElement {
  return h('table', { class: `stats ${cls}` },
    h('thead', {}, h('tr', {}, ...head.map((x) => h('th', { scope: 'col', text: x })))),
    h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', {}, c)))))))
}

function pairsTable (s: Stats, m: Metric): HTMLTableElement {
  const pairs = s.conditions[0]?.pairs.map((p) => p.pair) ?? []
  const pass = m === 'dEOK' ? 9 : m.endsWith('op') || m === 'ownTop' ? 1.9 : 1
  return table(['pair', ...s.conditions.map((c) => c.abbr)], pairs.map((pair, i) => [
    pair,
    ...s.conditions.map((c) => {
      const p = c.pairs[i]
      const v = p !== undefined ? value(p, m) : NaN
      return h('span', { class: v < pass ? 'low' : '', text: f(v, m === 'dEOK' ? 1 : 2) })
    })
  ]), 'wide')
}

export function statsView (s: Stats, measuredDetail: string[]): HTMLElement {
  const out = h('div', { class: 'stats-body' })
  out.append(h('p', { class: 'headline' },
    h('strong', { text: `J ${f(s.J.strip)}` }), ` on 64-px strips (${s.J.stripAt}); ${f(s.J.top)} on top stickers (${s.J.topAt}). At this size (top ${f(s.J.ownPx.sticker, 1)} px, strip ${f(s.J.ownPx.strip, 1)} px): ${f(s.J.own.strip)} / ${f(s.J.own.top)}. Stone cross-check: ${f(s.J.stoneStrip)}.`))

  out.append(h('ul', { class: 'badges' }, ...s.criteria.map((c) => h('li', { class: c.pass === null ? 'wait' : c.pass ? 'pass' : 'fail' },
    h('span', { class: 'badge', text: `${c.id} ${c.pass === null ? '…' : c.pass ? 'pass' : 'fail'}` }),
    h('span', { class: 'crit', text: c.label }),
    h('span', { class: 'val', text: c.value + (c.note !== undefined ? ` · ${c.note}` : '') })))))

  // Pairwise differences under every condition.
  const metric = h('select', { 'aria-label': 'Measure' }, ...METRICS.map(([v, t]) => h('option', { value: v, text: t })))
  const holder = h('div', { class: 'scroll' }, pairsTable(s, 'strip'))
  metric.addEventListener('change', () => holder.replaceChildren(pairsTable(s, metric.value as Metric)))
  out.append(h('details', {}, h('summary', { text: 'Pairs under every condition' }),
    h('p', { class: 'hint', text: 'Size-scaled values: 1 means half of observers see the difference. Machado anomalies at severity 0.6.' }), metric, holder,
    h('p', { class: 'hint', text: CONDITIONS.map((c) => `${c.abbr} ${c.label}`).join(' · ') })))

  // Contrast.
  const contrastRows = s.contrast.map((c) => [`${c.theme} ${ABBR[c.sticker]}`, c.against, c.color, f(c.wcag), f(c.apca, 0)])
  out.append(h('details', {}, h('summary', { text: 'Contrast (WCAG 2.x, with APCA)' }),
    contrastRows.length > 0 ? table(['sticker', 'touches', 'color', 'WCAG', 'APCA |Lc|'], contrastRows) : h('p', { class: 'hint', text: 'The stickers touch only each other.' }),
    s.touchesStickers.length > 0 ? table(['touching stickers', 'WCAG'], s.touchesStickers.map((p) => [p.pair, f(p.wcag)])) : null,
    table(['edge', 'element', 'page', 'card', 'APCA page', 'APCA card'], s.edge.map((e) => [e.theme, e.element, f(e.page), f(e.card), f(e.apcaPage, 0), f(e.apcaCard, 0)]))))

  // Naming.
  out.append(h('details', {}, h('summary', { text: 'Color naming (c3)' }),
    table(['sticker', 'P(family)', 'P(term)', 'most likely family', 'top terms'], s.naming.map((n) => [
      `${n.role}${n.role === 'white' ? ' (exempt)' : ''}`, f(n.family), f(n.term), n.top, n.terms.map(([t, p]) => `${t} ${f(p)}`).join(', ')
    ])),
    h('p', { class: 'hint', text: `Mask P(gray) ${f(s.maskGrey)}${s.maskVsPlate !== null ? `; mask against the plate ${f(s.maskVsPlate)}:1` : ''}.` })))

  // Mask distance.
  out.append(h('details', {}, h('summary', { text: 'Mask distance in L*' }),
    h('div', { class: 'scroll' }, table(['sticker', ...s.conditions.map((c) => c.abbr)], ROLES.slice(0, 6).map((r, i) => [
      r, ...s.conditions.map((c) => { const v = c.maskDL[i]?.[1] ?? NaN; return h('span', { class: v < 13 ? 'low' : '', text: f(v, 1) }) })
    ]), 'wide'))))

  // Ladders, theming, accent.
  out.append(h('details', {}, h('summary', { text: 'Lightness ladders' }),
    h('p', {}, h('strong', { text: 'OKLCH L: ' }), s.ladder.map((x) => `${x.name} ${f(x.L, 0)}`).join(' < ')),
    h('p', {}, h('strong', { text: 'CAM16 J, dark surround: ' }), s.cam16.map((x) => `${x.name} ${f(x.J, 0)}`).join(' < '))))
  out.append(h('details', {}, h('summary', { text: 'Theme invariance, surfaces and gamut' }),
    table(['check', 'holds', 'detail'], s.theming.map((t) => [t.what, t.ok ? 'yes' : 'no', t.detail]))))
  out.append(h('details', {}, h('summary', { text: 'Accent' }),
    h('p', { text: `Nearest sticker: ${f(s.accent.min, 1)} ΔEOK × 100 (${s.accent.at}), over both themes and every condition.` })))
  if (measuredDetail.length > 0) {
    out.append(h('details', {}, h('summary', { text: 'Rendering measurements (T-perm)' }),
      h('ul', { class: 'plain' }, ...measuredDetail.map((d) => h('li', { text: d })))))
  }
  return out
}
