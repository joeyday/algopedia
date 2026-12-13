// The live preview on an edit page: keeps the parts of it that can be edited in
// step with the form, with no request to the server. The server rendered the
// rest, and the same functions that save a page read the fields here, so what
// shows is what gets saved.
import { cleanName } from '../case-names'
import { parseCaseAliases } from '../case-urls'
import { renderMarkdown } from '../markdown'
import { parseMethodAliases } from '../method-names'
import { parseSetAliases } from '../set-names'

export type NamedKind = 'case' | 'set' | 'method'

/** What the preview shows for the name and aliases fields, cleaned as a save cleans them. */
export function previewNames (kind: NamedKind, nameField: string, aliasesField: string): { name: string, aliases: string[] } {
  const name = cleanName(nameField)
  const text = aliasesField.replace(/\r\n/g, '\n')
  if (kind === 'method') return { name, aliases: parseMethodAliases(text, name) }
  const parse = kind === 'case' ? parseCaseAliases : parseSetAliases
  return { name, aliases: parse(text, name !== '' ? name : null) }
}

export function startPreview (document: Document): void {
  const form = document.querySelector<HTMLFormElement>('form#editor')
  const page = document.querySelector<HTMLElement>('.preview-page')
  if (form === null || page === null) return
  const all = (part: string): HTMLElement[] => [...page.querySelectorAll<HTMLElement>(`[data-preview="${part}"]`)]
  const show = (part: string, shown: boolean): void => { for (const el of all(part)) el.hidden = !shown }
  const write = (part: string, text: string): void => { for (const el of all(part)) el.textContent = text }
  const field = (name: string): HTMLInputElement | HTMLTextAreaElement | null => form.querySelector(`[name="${name}"]`)
  const kind = page.dataset.kind

  function updateBody (): void {
    // A save turns CRLF into LF, and so does this.
    const text = (field('body')?.value ?? '').replace(/\r\n/g, '\n')
    const written = text.trim() !== ''
    for (const el of all('body')) el.innerHTML = renderMarkdown(text)
    show('body', written)
    show('empty-body', !written)
  }

  function updateNames (): void {
    const nameField = field('name')
    if (nameField === null || (kind !== 'case' && kind !== 'set' && kind !== 'method')) return
    const { name, aliases } = previewNames(kind, nameField.value, field('aliases')?.value ?? '')
    const named = name !== ''
    write('name', name)
    show('name', named)
    show('unnamed', !named)
    for (const el of all('id-line')) el.hidden = !named && el.dataset.always === undefined
    write('aliases', aliases.join(', '))
    show('aliases-line', aliases.length > 0)
    for (const el of all('crumb')) el.textContent = named ? name : el.dataset.unnamed ?? ''
  }

  const order = form.querySelector('.set-order')

  /** A method's alg sets: the ticked ones, in the order the form lists them. */
  function updateSets (): void {
    if (order === null) return
    const boxes = [...order.querySelectorAll<HTMLInputElement>('input[name="set"]')]
    for (const list of all('sets')) {
      for (const box of boxes) {
        const item = list.querySelector<HTMLElement>(`[data-set="${box.value}"]`)
        if (item === null) continue
        item.hidden = !box.checked
        list.append(item)
      }
    }
    const used = boxes.some((b) => b.checked)
    show('sets', used)
    show('no-sets', !used)
  }

  form.addEventListener('input', (e) => {
    const name = (e.target as HTMLInputElement).name
    if (name === 'body') updateBody()
    if (name === 'name' || name === 'aliases') updateNames()
  })
  form.addEventListener('change', (e) => { if ((e.target as HTMLInputElement).name === 'set') updateSets() })
  // Dragging and the arrow buttons reorder the list without any input event.
  if (order !== null) new MutationObserver(updateSets).observe(order, { childList: true })

  // Following a link would lose what's been typed, so links open in a new tab.
  page.addEventListener('click', (e) => {
    const link = (e.target as Element).closest('a')
    if (link === null) return
    e.preventDefault()
    window.open(link.href, '_blank', 'noopener')
  })

  // The browser may have restored what was typed before, as after going back.
  updateBody()
  updateNames()
  updateSets()
  page.hidden = false
}
