// The submit page in the browser: it analyzes what's typed and shows it as the
// server would, with the names the page was sent, then asks whether the alg has
// a page yet. Kept out of the page so tests can run it.
import { analyze } from '../analyzer'
import { analysisHtml, submitActionsHtml, type AlgStatus } from './analysis-html'

export function startSubmit (document: Document): void {
  const find = <E extends Element>(selector: string): E => {
    const found = document.querySelector<E>(selector)
    if (found === null) throw new Error(`The submit page has no ${selector}.`)
    return found
  }
  const input = find<HTMLInputElement>('#alg')
  const out = find<HTMLElement>('#analysis')
  const actions = find<HTMLElement>('#actions')
  const setNames = JSON.parse(out.dataset.setNames ?? '{}') as Record<string, string>
  const setName = (id: string): string | undefined => setNames[id]
  const puzzleName = out.dataset.puzzleName
  /** The analysis, with the case links the server's answer about the alg allows. */
  const show = (result: Awaited<ReturnType<typeof analyze>> | undefined, status: AlgStatus | undefined): void => {
    out.innerHTML = analysisHtml(result, {
      setName,
      puzzleName,
      caseIds: (setId) => status?.cases?.[setId],
      caseName: (setId, caseId) => status?.caseNames?.[`${setId}/${caseId}`],
      caseUrlName: (setId, caseId) => status?.caseUrls?.[`${setId}/${caseId}`]
    })
  }
  const known = new Map<string, AlgStatus>() // canonical → status, so retyping doesn't refetch
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  function showActions (html: string): void {
    actions.innerHTML = html
    actions.hidden = html === ''
  }

  async function update (): Promise<void> {
    const mine = ++seq
    const text = input.value
    const result = text.trim() !== '' ? await analyze(text) : undefined
    if (mine !== seq) return // a newer keystroke won
    show(result, result?.ok === true ? known.get(result.analysis.canonical) : undefined)
    const url = new URL(location.href)
    if (text.trim() !== '') url.searchParams.set('alg', text)
    else url.searchParams.delete('alg')
    history.replaceState(null, '', url)

    clearTimeout(timer)
    if (result?.ok !== true) { showActions(''); return }
    const canonical = result.analysis.canonical
    const cached = known.get(canonical)
    showActions(submitActionsHtml(canonical, cached))
    if (cached !== undefined) return
    // Wait for a pause in typing before asking the server.
    const ask = async (): Promise<void> => {
      try {
        const res = await fetch(`/api/alg-status?alg=${encodeURIComponent(canonical)}`)
        if (!res.ok) throw new Error(String(res.status))
        const status = (await res.json()) as AlgStatus
        known.set(canonical, status)
        if (mine === seq) show(result, status)
        if (mine === seq) showActions(submitActionsHtml(canonical, status))
      } catch {
        if (mine === seq) showActions('')
      }
    }
    timer = setTimeout(() => { ask().catch(console.error) }, 250)
  }
  input.addEventListener('input', () => { update().catch(console.error) })
  input.form?.addEventListener('submit', (e) => e.preventDefault())
}
