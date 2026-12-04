// A small toolkit for the diagram lab's controls: elements, labeled sliders
// with named values, selects, checkboxes and OKLCH color pickers.
import { linOf, linToOklch, parseColor, linToHex, inGamut, type Vec3 } from '../diagram-engine/color'
import type { Themed } from '../diagram-engine/options'

type Attrs = Record<string, string | number | boolean | undefined>
type Child = Node | string | null | undefined | false

let uid = 0
/** A unique id for labels. */
export const nextId = (prefix = 'c'): string => `${prefix}${++uid}`

export function h<K extends keyof HTMLElementTagNameMap> (tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue
    if (k === 'class') el.className = String(v)
    else if (k === 'text') el.textContent = String(v)
    else el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c)
  return el
}

/** Called after a control edits the options: 'input' while dragging, 'change' when done, 'rebuild' when other controls depend on it. */
export type Notify = (kind: 'input' | 'change' | 'rebuild') => void

const fmtNum = (v: number, step: number): string => {
  const d = step >= 1 ? 0 : Math.min(4, Math.max(0, -Math.floor(Math.log10(step))))
  return v.toFixed(d)
}

/** A slider and number box, with an optional select of named values. */
export function slider (label: string, get: () => number, set: (v: number) => void, notify: Notify, opts: { min: number, max: number, step: number, named?: Array<[string, number]>, unit?: string, hint?: string }): HTMLElement {
  const id = nextId()
  const range = h('input', { type: 'range', id, min: opts.min, max: opts.max, step: opts.step, value: get() })
  const box = h('input', { type: 'number', min: opts.min, max: opts.max, step: opts.step, value: fmtNum(get(), opts.step), 'aria-label': `${label} value`, class: 'num' })
  let named: HTMLSelectElement | null = null
  const sync = (): void => {
    range.value = String(get())
    box.value = fmtNum(get(), opts.step)
    if (named !== null) named.value = opts.named?.find(([, v]) => Math.abs(v - get()) < 1e-9)?.[1].toString() ?? ''
  }
  const apply = (v: number, kind: 'input' | 'change'): void => {
    if (!Number.isFinite(v)) return
    set(v)
    sync()
    notify(kind)
  }
  range.addEventListener('input', () => apply(Number(range.value), 'input'))
  range.addEventListener('change', () => apply(Number(range.value), 'change'))
  box.addEventListener('change', () => apply(Number(box.value), 'change'))
  const row = h('div', { class: 'ctl' }, h('label', { for: id, text: label }), range, box, opts.unit !== undefined ? h('span', { class: 'unit', text: opts.unit }) : null)
  if (opts.named !== undefined) {
    named = h('select', { 'aria-label': `${label}: named values` }, h('option', { value: '', text: 'named…' }), ...opts.named.map(([n, v]) => h('option', { value: String(v), text: n })))
    named.addEventListener('change', () => { if (named !== null && named.value !== '') apply(Number(named.value), 'change') })
    row.append(named)
  }
  if (opts.hint !== undefined) row.append(h('span', { class: 'hint', text: opts.hint }))
  sync()
  return row
}

export function select<T extends string> (label: string, get: () => T, set: (v: T) => void, notify: Notify, options: Array<[T, string]>, kind: 'change' | 'rebuild' = 'change'): HTMLElement {
  const id = nextId()
  const el = h('select', { id }, ...options.map(([v, text]) => h('option', { value: v, text })))
  el.value = get()
  el.addEventListener('change', () => { set(el.value as T); notify(kind) })
  return h('div', { class: 'ctl' }, h('label', { for: id, text: label }), el)
}

export function checkbox (label: string, get: () => boolean, set: (v: boolean) => void, notify: Notify, kind: 'change' | 'rebuild' = 'change'): HTMLElement {
  const id = nextId()
  const el = h('input', { type: 'checkbox', id })
  el.checked = get()
  el.addEventListener('change', () => { set(el.checked); notify(kind) })
  return h('div', { class: 'ctl check' }, el, h('label', { for: id, text: label }))
}

/** A select that applies one of several named settings, then rebuilds the controls. */
export function namedValues<T> (label: string, entries: Array<[string, T]>, apply: (v: T) => void, notify: Notify): HTMLElement {
  const id = nextId()
  const el = h('select', { id }, h('option', { value: '', text: 'choose…' }), ...entries.map(([n], i) => h('option', { value: String(i), text: n })))
  el.addEventListener('change', () => {
    const e = entries[Number(el.value)]
    if (el.value === '' || e === undefined) return
    apply(e[1])
    notify('rebuild')
  })
  return h('div', { class: 'ctl' }, h('label', { for: id, text: label }), el)
}

const oklchOf = (css: string): Vec3 => {
  try { return linToOklch(linOf(css)) } catch { return [0, 0, 0] }
}
const oklchCss = (L: number, C: number, H: number): string => `oklch(${(L * 100).toFixed(1)}% ${C.toFixed(3)} ${C < 0.0005 ? 0 : H.toFixed(1)})`

/** One color: a swatch, a hex or CSS field, and OKLCH sliders. */
export function colorField (label: string, get: () => string, set: (v: string) => void, notify: Notify): HTMLElement {
  const id = nextId()
  const swatch = h('span', { class: 'swatch', 'aria-hidden': 'true' })
  const field = h('input', { type: 'text', id, class: 'css', spellcheck: 'false', autocomplete: 'off' })
  const hex = h('input', { type: 'text', class: 'hex', 'aria-label': `${label} hex`, spellcheck: 'false', autocomplete: 'off', maxlength: 9 })
  const warn = h('span', { class: 'warn' })
  const parts = (['L', 'C', 'H'] as const).map((k) => {
    const rid = nextId()
    const [min, max, step] = k === 'L' ? [0, 100, 0.1] : k === 'C' ? [0, 0.37, 0.001] : [0, 360, 0.5]
    const r = h('input', { type: 'range', id: rid, min, max, step })
    return { k, r, el: h('span', { class: 'okl' }, h('label', { for: rid, text: k }), r) }
  })
  const sync = (): void => {
    const v = get()
    field.value = v
    const c = parseColor(v)
    swatch.style.background = c !== undefined ? v : 'transparent'
    const lin = c !== undefined ? linOf(v) : undefined
    hex.value = lin !== undefined ? linToHex(lin) : ''
    warn.textContent = c === undefined ? 'unreadable' : lin !== undefined && !inGamut(lin) ? 'outside sRGB' : ''
    const [L, C, H] = oklchOf(v)
    for (const p of parts) p.r.value = String(p.k === 'L' ? L * 100 : p.k === 'C' ? C : H)
  }
  const apply = (v: string, kind: 'input' | 'change'): void => {
    if (parseColor(v) === undefined) { sync(); return }
    set(v)
    sync()
    notify(kind)
  }
  field.addEventListener('change', () => apply(field.value.trim(), 'change'))
  hex.addEventListener('change', () => {
    const v = hex.value.trim()
    apply(v.startsWith('#') ? v : `#${v}`, 'change')
  })
  for (const p of parts) {
    const fromSliders = (): string => {
      const [L, C, H] = parts.map((x) => Number(x.r.value)) as Vec3
      return oklchCss(L / 100, C, H)
    }
    p.r.addEventListener('input', () => apply(fromSliders(), 'input'))
    p.r.addEventListener('change', () => apply(fromSliders(), 'change'))
  }
  sync()
  const details = h('details', { class: 'picker' }, h('summary', { text: 'OKLCH' }), ...parts.map((p) => p.el), h('span', { class: 'hint', text: 'Hex:' }), hex)
  return h('div', { class: 'ctl color' }, h('label', { for: id, text: label }), swatch, field, warn, details)
}

/** A color that may differ per theme. */
export function themedField (label: string, get: () => Themed, set: (v: Themed) => void, notify: Notify): HTMLElement {
  const v = get()
  const wrap = h('div', { class: 'themed' })
  const split = typeof v !== 'string'
  wrap.append(checkbox(`${label}: separate dark-mode value`, () => typeof get() !== 'string', (on) => {
    const cur = get()
    set(on ? { light: typeof cur === 'string' ? cur : cur.light, dark: typeof cur === 'string' ? cur : cur.dark } : (typeof cur === 'string' ? cur : cur.light))
  }, notify, 'rebuild'))
  if (!split) wrap.append(colorField(label, () => { const c = get(); return typeof c === 'string' ? c : c.light }, (c) => set(c), notify))
  else {
    for (const t of ['light', 'dark'] as const) {
      wrap.append(colorField(`${label} (${t})`, () => { const c = get(); return typeof c === 'string' ? c : c[t] }, (c) => {
        const cur = get()
        const both = typeof cur === 'string' ? { light: cur, dark: cur } : { ...cur }
        both[t] = c
        set(both)
      }, notify))
    }
  }
  return wrap
}

/** Save text as a file. */
export function download (name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = h('a', { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
