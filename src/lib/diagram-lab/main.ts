// The diagram lab (/diagram-test): rows of designs drawing the same cases,
// with every option as a control, page-wide viewing conditions and live stats.
import type { StickerKey } from '../analyzer/diagram'
import type { LabCase, LabData } from '../server/diagram-lab'
import { CONDITIONS, type Condition } from '../diagram-engine/cvd'
import { FORMAT_VERSION, OptionsError, PRESETS, parseConfiguration, presetOptions, todayOptions, tok, type Configuration, type DiagramOptions } from '../diagram-engine/options'
import { render, type DiagramCase, type RenderResult } from '../diagram-engine/render'
import type { Stats } from '../diagram-engine/stats'
import { buildControls } from './controls'
import { download, h, nextId, type Notify } from './dom'
import { measure, rasterize } from './raster'
import { statsView } from './stats-view'
import { DEFAULT_VIEWING, colorTransform, transforms, type Viewing } from './view'

const STORAGE_KEY = 'algopedia:diagram-lab'
const INK = { light: 'oklch(22.7% 0.004 85)', dark: 'oklch(94% 0.005 95)' }

type SampleMode = 'curated' | 'all' | 'random'
interface PageState { sets: string[], sample: SampleMode, seed: number, viewing: Viewing }
interface Saved { version: number, page: PageState, rows: Array<{ name: string, options: DiagramOptions, open: string[] }> }

interface Figure { holder: HTMLElement, kase: DiagramCase, condition: Condition | null, svg: string, bg: string, size: number, filter: string, token: number }
interface Row {
  key: number
  name: string
  options: DiagramOptions
  open: Set<string>
  el: HTMLElement
  diagrams: HTMLElement
  controls: HTMLElement
  statsEl: HTMLElement
  figures: Figure[]
  frame: number
  statsTimer: number
  statsToken: number
}

const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (el === null) throw new Error(`#${id} is missing.`)
  return el as T
}

// ---- Data ----

const data = JSON.parse(byId('lab-data').textContent ?? '{}') as LabData
const sticker = (c: LabCase): StickerKey[] => data.positions.map(([face, row, col], i) => ({ face, row, col, color: (c.colors[i] ?? 'M') as StickerKey['color'] }))
const toCase = (c: LabCase, setName: string): DiagramCase => ({ stickers: sticker(c), view: c.view, set: c.set, label: `${setName} ${c.name}` })
const mixed = data.sets.find((s) => s.id === 'Mixed')
const tperm = mixed?.cases[0] !== undefined ? toCase(mixed.cases[0], 'PLL') : null

// ---- State ----

const defaultPage = (): PageState => ({ sets: ['Mixed'], sample: 'curated', seed: 1, viewing: { ...DEFAULT_VIEWING } })
let page: PageState = defaultPage()
const rows: Row[] = []
let rowKey = 0

function load (): Array<{ name: string, options: DiagramOptions, open: string[] }> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return []
    const saved = JSON.parse(raw) as Saved
    if (saved.version !== FORMAT_VERSION) return []
    page = { ...defaultPage(), ...saved.page, viewing: { ...DEFAULT_VIEWING, ...saved.page.viewing } }
    return saved.rows.flatMap((r) => {
      try { return [{ name: parseConfiguration({ version: FORMAT_VERSION, name: r.name, options: r.options }).name, options: r.options, open: r.open }] } catch { return [] }
    })
  } catch { return [] }
}

let saveTimer = 0
function save (): void {
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    const saved: Saved = { version: FORMAT_VERSION, page, rows: rows.map((r) => ({ name: r.name, options: r.options, open: [...r.open] })) }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)) } catch { /* private mode or full: the page still works */ }
  }, 300)
}

// ---- The cases every row draws ----

function mulberry (seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function caseGroups (): Array<{ title: string, cases: DiagramCase[] }> {
  return data.sets.filter((s) => page.sets.includes(s.id)).map((s, si) => {
    let picked: LabCase[]
    if (page.sample === 'all') picked = s.cases
    else if (page.sample === 'random') {
      const rnd = mulberry(page.seed * 1000 + si)
      const idx = s.cases.map((_, i) => i)
      for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [idx[i], idx[j]] = [idx[j] ?? 0, idx[i] ?? 0] }
      picked = idx.slice(0, 9).flatMap((i) => s.cases[i] ?? [])
    } else picked = s.sample.flatMap((i) => s.cases[i] ?? [])
    return { title: `${s.name}${page.sample === 'all' ? ` (${s.cases.length})` : ''}`, cases: picked.map((c) => toCase(c, s.id === 'Mixed' ? (c.set ?? '') : s.name)) }
  })
}

// ---- Drawing ----

const bgOf = (o: DiagramOptions): string => (o.background === 'page' ? o.surfaces[o.theme].page : o.surfaces[o.theme].card)
const fileName = (s: string): string => s.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '')

function buildFigures (row: Row): void {
  const groups = caseGroups()
  const conditions: Array<Condition | null> = page.viewing.showAll ? CONDITIONS.map((c) => c.id) : [null]
  row.figures = []
  const blocks = groups.map((g) => h('section', { class: 'set-block' },
    h('h2', { text: g.title }),
    h('div', { class: 'cases' }, ...g.cases.map((kase) => {
      const figs = conditions.map((condition) => {
        const holder = h('div', { class: 'holder', 'data-fig': '' })
        const fig: Figure = { holder, kase, condition, svg: '', bg: '', size: 0, filter: '', token: 0 }
        row.figures.push(fig)
        const dl = h('button', { type: 'button', class: 'dl', title: 'Download this diagram as an SVG file', text: 'SVG' })
        dl.addEventListener('click', () => download(`${fileName(`${row.name}-${kase.label}${condition !== null ? `-${condition}` : ''}`)}.svg`, `<?xml version="1.0" encoding="UTF-8"?>\n${drawOne(row, fig, true).svg}\n`, 'image/svg+xml'))
        return h('figure', {}, holder, h('figcaption', {}, condition !== null ? `${CONDITIONS.find((c) => c.id === condition)?.abbr ?? ''} ` : '', kase.label.replace(/^\S+ /, ''), ' ', dl))
      })
      return figs.length === 1 ? (figs[0] ?? h('div')) : h('div', { class: 'cvd-group' }, ...figs)
    }))))
  const demo = h('div', { class: 'accent-demo' },
    h('a', { href: '#lab-top', text: 'Link in the accent' }),
    h('span', { class: 'ring', text: 'Focus ring' }))
  row.diagrams.replaceChildren(demo, ...blocks)
}

function drawOne (row: Row, fig: Figure, standalone = false): RenderResult {
  const v = page.viewing
  const condition = fig.condition ?? v.condition
  const transform = colorTransform(v, row.options.adjust, condition)
  return render(fig.kase, row.options, { ...(transform !== undefined ? { transform } : {}), inlineFilter: standalone && transform === undefined })
}

function draw (row: Row): void {
  const o = row.options
  const v = page.viewing
  const theme = o.theme
  row.diagrams.style.setProperty('--row-bg', bgOf(o))
  row.diagrams.style.setProperty('--row-ink', INK[theme])
  row.diagrams.style.setProperty('--accent', tok(o.accent, theme))
  for (const fig of row.figures) {
    const r = drawOne(row, fig)
    const filter = [transforms(v) ? '' : r.cssFilter, v.blur ? `blur(${v.blurRadius * (v.ratio > 0 ? v.ratio : 1)}px)` : ''].filter((x) => x !== '').join(' ')
    if (r.svg === fig.svg && fig.size === o.size && fig.bg === bgOf(o) && fig.filter === filter && fig.holder.dataset.ratio === String(v.ratio) && fig.holder.dataset.enlarge === String(v.enlarge)) continue
    fig.svg = r.svg
    fig.size = o.size
    fig.bg = bgOf(o)
    fig.filter = filter
    fig.holder.dataset.ratio = String(v.ratio)
    fig.holder.dataset.enlarge = String(v.enlarge)
    if (v.ratio === 0) {
      fig.holder.innerHTML = r.svg
      fig.holder.style.filter = filter
    } else {
      // Draw at the simulated ratio, then enlarge so its pixels show whatever the screen.
      const token = ++fig.token
      const canvas = fig.holder.querySelector('canvas') ?? h('canvas', { role: 'img', 'aria-label': fig.kase.label })
      rasterize(r.svg, o.size, v.ratio, fig.bg, filter, canvas).then((c) => {
        if (token !== fig.token) return
        c.style.width = `${(c.width * v.enlarge) / window.devicePixelRatio}px`
        c.style.height = `${(c.height * v.enlarge) / window.devicePixelRatio}px`
        if (c.parentElement !== fig.holder) fig.holder.replaceChildren(c)
        fig.holder.style.filter = ''
      }).catch(console.error)
    }
  }
}

function schedule (row: Row): void {
  if (row.frame !== 0) return
  row.frame = requestAnimationFrame(() => { row.frame = 0; draw(row) })
}

// ---- Stats ----

let statsModule: Promise<typeof import('../diagram-engine/stats')> | undefined
function scheduleStats (row: Row): void {
  clearTimeout(row.statsTimer)
  row.statsTimer = window.setTimeout(() => { updateStats(row).catch(console.error) }, 250)
}
async function updateStats (row: Row): Promise<void> {
  if (tperm === null) return
  const token = ++row.statsToken
  statsModule ??= import('../diagram-engine/stats')
  const { computeStats } = await statsModule
  const o = structuredClone(row.options)
  const r = render(tperm, o)
  const width = (key: string, axis: 0 | 1): number => {
    const t = r.tiles.find((x) => x.key === key)
    if (t === undefined) return 0
    const vs = t.final.map((p) => p[axis])
    return (Math.max(...vs) - Math.min(...vs)) * r.scale
  }
  const ownPx = { sticker: width('U1,1', 0), strip: width('F1', 1) }
  let stats: Stats
  try { stats = computeStats(o, ownPx) } catch (e) { row.statsEl.replaceChildren(h('p', { class: 'error', text: `Stats failed: ${String(e)}` })); return }
  row.statsEl.replaceChildren(statsView(stats, []))
  try {
    const m = await measure(tperm, o, page.viewing.ratio)
    if (token !== row.statsToken) return
    row.statsEl.replaceChildren(statsView(computeStats(o, ownPx, m), m.detail))
  } catch (e) {
    if (token === row.statsToken) row.statsEl.append(h('p', { class: 'error', text: `Rendering measurements failed: ${String(e)}` }))
  }
}

// ---- Rows ----

function changed (row: Row): Notify {
  return (kind) => {
    if (kind === 'input') { schedule(row); return }
    if (kind === 'rebuild') rebuildControls(row)
    draw(row)
    scheduleStats(row)
    save()
    syncHeader(row)
  }
}

function rebuildControls (row: Row): void {
  row.controls.replaceChildren(...buildControls(row.options, changed(row), row.open))
}

function syncHeader (row: Row): void {
  const theme = row.el.querySelector<HTMLSelectElement>('select.theme')
  if (theme !== null) theme.value = row.options.theme
}

function exportRow (row: Row): string {
  const c: Configuration = { version: FORMAT_VERSION, name: row.name, options: row.options }
  return JSON.stringify(c)
}

function addRow (name: string, options: DiagramOptions, open: string[] = [], at = rows.length): Row {
  const key = ++rowKey
  const nameId = nextId('name')
  const nameInput = h('input', { type: 'text', id: nameId, value: name, class: 'row-name', maxlength: 200 })
  const preset = h('select', { 'aria-label': 'Load a preset into this row' }, h('option', { value: '', text: 'Load preset…' }),
    ...[...new Set(PRESETS.map((p) => p.group))].map((g) => h('optgroup', { label: g }, ...PRESETS.filter((p) => p.group === g).map((p) => h('option', { value: p.id, text: `${p.id}: ${p.name}` })))))
  const theme = h('select', { class: 'theme', 'aria-label': 'Theme' }, h('option', { value: 'light', text: 'Light' }), h('option', { value: 'dark', text: 'Dark' }))
  theme.value = options.theme
  const btn = (text: string, title: string): HTMLButtonElement => h('button', { type: 'button', title, text })
  const dup = btn('Duplicate', 'Duplicate this row'); const up = btn('↑', 'Move up'); const down = btn('↓', 'Move down'); const del = btn('Remove', 'Remove this row')
  const copy = btn('Copy JSON', 'Copy this row as JSON'); const dl = btn('Download JSON', 'Download this row as JSON')
  const diagrams = h('div', { class: 'diagrams' })
  const statsEl = h('div', { class: 'row-stats' }, h('p', { class: 'hint', text: 'Computing…' }))
  const controls = h('div', { class: 'controls' })
  const el = h('article', { class: 'row' },
    h('header', { class: 'row-head' }, h('label', { for: nameId, class: 'visually-hidden', text: 'Row name' }), nameInput, preset, theme, dup, up, down, copy, dl, del),
    diagrams,
    h('div', { class: 'row-panels' },
      h('details', { class: 'panel', open: true }, h('summary', { text: 'Stats and scores' }), statsEl),
      h('details', { class: 'panel', open: true }, h('summary', { text: 'Options' }), controls)))
  const row: Row = { key, name, options, open: new Set(open), el, diagrams, controls, statsEl, figures: [], frame: 0, statsTimer: 0, statsToken: 0 }
  const notify = changed(row)

  nameInput.addEventListener('change', () => { row.name = nameInput.value.trim() === '' ? 'Untitled' : nameInput.value.trim(); nameInput.value = row.name; save() })
  preset.addEventListener('change', () => {
    const p = PRESETS.find((x) => x.id === preset.value)
    preset.value = ''
    if (p === undefined) return
    row.options = presetOptions(p, row.options)
    row.name = `${p.id} ${p.name}`
    nameInput.value = row.name
    notify('rebuild')
  })
  theme.addEventListener('change', () => { row.options.theme = theme.value === 'dark' ? 'dark' : 'light'; notify('rebuild') })
  dup.addEventListener('click', () => { const r = addRow(`${row.name} (copy)`, structuredClone(row.options), [...row.open], rows.indexOf(row) + 1); r.el.scrollIntoView({ block: 'nearest' }); save() })
  up.addEventListener('click', () => move(row, -1))
  down.addEventListener('click', () => move(row, 1))
  del.addEventListener('click', () => {
    if (!window.confirm(`Remove “${row.name}”?`)) return
    rows.splice(rows.indexOf(row), 1)
    el.remove()
    save()
  })
  copy.addEventListener('click', () => { copyText(exportRow(row), `Copied “${row.name}” as JSON.`).catch(console.error) })
  dl.addEventListener('click', () => download(`${fileName(row.name)}.json`, exportRow(row) + '\n', 'application/json'))

  rows.splice(at, 0, row)
  const container = byId('rows')
  container.insertBefore(el, container.children[at] ?? null)
  rebuildControls(row)
  buildFigures(row)
  draw(row)
  scheduleStats(row)
  return row
}

function move (row: Row, by: number): void {
  const i = rows.indexOf(row)
  const j = i + by
  if (j < 0 || j >= rows.length) return
  rows.splice(i, 1)
  rows.splice(j, 0, row)
  byId('rows').insertBefore(row.el, rows[j + 1]?.el ?? null)
  save()
}

// ---- Sharing ----

const status = byId('status')
const say = (text: string, error = false): void => { status.textContent = text; status.classList.toggle('error', error) }

async function copyText (text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    say(done)
  } catch {
    const area = byId<HTMLTextAreaElement>('import-text')
    area.value = text
    area.select()
    say('The clipboard isn’t available here, so the text is in the import box, selected for copying.')
  }
}

/** Configurations from pasted or loaded text: one JSON object, a JSON array, or JSONL. */
function parseImport (text: string): Configuration[] {
  const trimmed = text.trim()
  if (trimmed === '') throw new OptionsError('Nothing to import.')
  let items: unknown[]
  let lines: number[] | null = null
  try {
    const whole: unknown = JSON.parse(trimmed)
    items = Array.isArray(whole) ? whole : [whole]
  } catch {
    const parts = trimmed.split('\n').map((l, i) => [l.trim(), i + 1] as const).filter(([l]) => l !== '')
    lines = parts.map(([, n]) => n)
    items = parts.map(([l, n]) => {
      try { return JSON.parse(l) as unknown } catch { throw new OptionsError(`Line ${n} isn’t valid JSON.`) }
    })
  }
  return items.map((item, i) => {
    try { return parseConfiguration(item) } catch (e) {
      if (!(e instanceof OptionsError)) throw e
      const where = lines !== null ? `Line ${lines[i] ?? i + 1}` : items.length > 1 ? `Configuration ${i + 1}` : 'Import'
      throw new OptionsError(`${where}: ${e.message}`)
    }
  })
}

function importText (text: string): void {
  try {
    const configs = parseImport(text)
    for (const c of configs) addRow(c.name, c.options)
    save()
    say(`Imported ${configs.length} row${configs.length === 1 ? '' : 's'}.`)
  } catch (e) {
    say(e instanceof OptionsError ? `Not imported. ${e.message}` : `Not imported: ${String(e)}`, true)
  }
}

// ---- Page controls ----

function wirePage (): void {
  for (const box of document.querySelectorAll<HTMLInputElement>('input[name="set"]')) {
    box.checked = page.sets.includes(box.value)
    box.addEventListener('change', () => {
      page.sets = [...document.querySelectorAll<HTMLInputElement>('input[name="set"]')].filter((b) => b.checked).map((b) => b.value)
      redrawAll(true)
    })
  }
  const sample = byId<HTMLSelectElement>('sample')
  sample.value = page.sample
  sample.addEventListener('change', () => { page.sample = sample.value as SampleMode; redrawAll(true) })
  byId('reshuffle').addEventListener('click', () => { page.seed++; page.sample = 'random'; sample.value = 'random'; redrawAll(true) })

  const v = page.viewing
  const bind = <K extends keyof Viewing>(id: string, key: K, read: (el: HTMLInputElement | HTMLSelectElement) => Viewing[K], rebuild = false): void => {
    const el = byId<HTMLInputElement | HTMLSelectElement>(id)
    if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = Boolean(v[key])
    else el.value = String(v[key])
    const out = document.querySelector<HTMLOutputElement>(`output[for="${id}"]`)
    const show = (): void => { if (out !== null) out.value = el.value }
    show()
    el.addEventListener('input', () => { v[key] = read(el); show(); redrawAll(rebuild) })
    el.addEventListener('change', () => { v[key] = read(el); show(); redrawAll(rebuild); for (const r of rows) scheduleStats(r) })
  }
  const num = (el: HTMLInputElement | HTMLSelectElement): number => Number(el.value)
  const on = (el: HTMLInputElement | HTMLSelectElement): boolean => el instanceof HTMLInputElement && el.checked
  bind('cvd', 'condition', (el) => el.value as Condition)
  bind('severity', 'severity', num)
  bind('show-all', 'showAll', on, true)
  bind('grayscale', 'grayscale', on)
  bind('blur', 'blur', on)
  bind('blur-radius', 'blurRadius', num)
  bind('ratio', 'ratio', num)
  bind('enlarge', 'enlarge', num)
  bind('magnifier', 'magnifier', on)
  bind('zoom', 'zoom', num)

  const addPreset = byId<HTMLSelectElement>('add-preset')
  for (const g of [...new Set(PRESETS.map((p) => p.group))]) {
    addPreset.append(h('optgroup', { label: g }, ...PRESETS.filter((p) => p.group === g).map((p) => h('option', { value: p.id, text: `${p.id}: ${p.name}` }))))
  }
  byId('add-row').addEventListener('click', () => {
    const p = PRESETS.find((x) => x.id === addPreset.value) ?? PRESETS[0]
    if (p === undefined) return
    const r = addRow(`${p.id} ${p.name}`, presetOptions(p))
    r.el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    save()
  })
  byId('import-button').addEventListener('click', () => importText(byId<HTMLTextAreaElement>('import-text').value))
  const file = byId<HTMLInputElement>('import-file')
  file.addEventListener('change', () => {
    const f = file.files?.[0]
    if (f === undefined) return
    f.text().then((t) => { importText(t); file.value = '' }).catch((e: unknown) => say(`Couldn’t read the file: ${String(e)}`, true))
  })
  const jsonl = (): string => rows.map(exportRow).join('\n') + '\n'
  byId('copy-all').addEventListener('click', () => { copyText(jsonl(), `Copied ${rows.length} rows as JSONL.`).catch(console.error) })
  byId('download-all').addEventListener('click', () => download('diagram-lab.jsonl', jsonl(), 'application/x-ndjson'))
}

function redrawAll (rebuildFigures: boolean): void {
  for (const r of rows) {
    if (rebuildFigures) buildFigures(r)
    draw(r)
  }
  save()
}

// ---- Magnifier ----

function wireMagnifier (): void {
  const loupe = byId<HTMLCanvasElement>('loupe')
  const ctx = loupe.getContext('2d')
  let token = 0
  document.addEventListener('pointermove', (e) => {
    const v = page.viewing
    const holder = v.magnifier && e.target instanceof Element ? e.target.closest<HTMLElement>('[data-fig]') : null
    const fig = holder !== null ? rows.flatMap((r) => r.figures).find((f) => f.holder === holder) : undefined
    if (holder === null || fig === undefined || ctx === null) { loupe.hidden = true; return }
    const rect = holder.getBoundingClientRect()
    const ratio = v.ratio > 0 ? v.ratio : window.devicePixelRatio
    const t = ++token
    rasterize(fig.svg, fig.size, ratio, fig.bg, fig.filter).then((c) => {
      if (t !== token) return
      const fx = (e.clientX - rect.left) / rect.width * c.width
      const fy = (e.clientY - rect.top) / rect.height * c.height
      const span = loupe.width / v.zoom
      ctx.imageSmoothingEnabled = false
      ctx.fillStyle = fig.bg
      ctx.fillRect(0, 0, loupe.width, loupe.height)
      ctx.drawImage(c, fx - span / 2, fy - span / 2, span, span, 0, 0, loupe.width, loupe.height)
      loupe.style.left = `${Math.min(window.innerWidth - loupe.offsetWidth - 8, e.clientX + 24)}px`
      loupe.style.top = `${Math.min(window.innerHeight - loupe.offsetHeight - 8, e.clientY + 24)}px`
      loupe.hidden = false
    }).catch(console.error)
  })
}

// ---- Start ----

const stored = load()
wirePage()
wireMagnifier()
if (stored.length > 0) for (const r of stored) addRow(r.name, r.options, r.open)
else {
  addRow('Today (light)', todayOptions())
  addRow('Today (dark)', todayOptions({ theme: 'dark', size: 96 }))
  const x1 = PRESETS.find((p) => p.id === 'X1')
  if (x1 !== undefined) addRow(`${x1.id} ${x1.name}`, presetOptions(x1))
}
save()
