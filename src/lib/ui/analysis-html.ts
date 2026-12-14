// Renders an analysis result as HTML. Shared by the server (alg pages, ?alg=)
// and the browser (live analysis while typing), so both look identical.
import type { Analysis, AlgSetId } from '../analyzer'
import { NO_MASK, renderDiagram } from '../analyzer/diagram'
import { analysis as copy, submitPage } from '../../copy'
import { algPath, casePath, setPath } from '../alg-url'
import { setLabel as labelOf } from '../set-names'
import { puzzlePath } from '../puzzle-names'

/** The built-in puzzle's name until a caller knows what it is called now: its path leads to it by its former name too. */
export const DEFAULT_SET_PUZZLE_NAME = '3×3×3'

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * An analysis as the page shows it. Each set's case is known by its stored id
 * when the caller has it (a stored alg's analysis does; one from the browser's
 * analyzer has only the case's key, so the id comes from the server, which makes
 * the case's link and name appear once it has answered).
 */
export type AnalysisView = Omit<Analysis, 'sets'> & { sets: ReadonlyArray<{ id: AlgSetId, name: string, diagram: string, caseId?: string | undefined }> }
export type AnalysisInput = { ok: true, analysis: AnalysisView } | { ok: false, error: string }

export interface AnalysisHtmlOptions {
  /** The ids of the cases an analysis without them puts the alg in, by set id, once the server has said. */
  caseIds?: ((setId: string) => string | undefined) | undefined
  showCanonical?: boolean | undefined
  /** The community name of a case, when the caller knows it. */
  caseName?: ((setId: string, caseId: string) => string | undefined) | undefined
  /** What a named case's canonical URL spells, which may be a short form of its name; without it, links use the name. */
  caseUrlName?: ((setId: string, caseId: string) => string | undefined) | undefined
  /** The community name of a set; without one the set is shown by the name it was built with. */
  setName?: ((setId: string) => string | undefined) | undefined
  /** The name of the puzzle the sets are on, which their URLs are under; without it, the one the site starts with. */
  puzzleName?: string | undefined
}

export function analysisHtml (result: AnalysisInput | undefined, opts: AnalysisHtmlOptions = {}): string {
  if (result == null) return `<p class="hint">${copy.emptyPrompt}</p>`
  if (!result.ok) return `<p class="error" role="alert">${esc(result.error)}</p>`
  const a = result.analysis
  const setLabel = (id: string): string => labelOf(id, opts.setName?.(id))
  const prefix = puzzlePath(opts.puzzleName ?? DEFAULT_SET_PUZZLE_NAME)
  const closing = a.closingRotation !== '' ? ` <span class="closing">[${esc(a.closingRotation)}]</span>` : ''
  const sets = (a.sets.length > 0)
    ? `<ul class="sets">${a.sets
        .map((s) => {
          const caseId = s.caseId ?? opts.caseIds?.(s.id)
          const name = caseId !== undefined ? opts.caseName?.(s.id, caseId) : undefined
          const href = caseId !== undefined ? casePath(prefix, setLabel(s.id), caseId, '', opts.caseUrlName?.(s.id, caseId)) : undefined
          const kase = caseId !== undefined ? `<p class="case"><a href="${href ?? ''}">${esc(copy.caseLink(caseId, name))}</a></p>` : ''
          return `<li class="set"><h2><a href="${setPath(prefix, setLabel(s.id))}">${esc(setLabel(s.id))}</a></h2><div class="diagram">${s.diagram}</div>${kase}</li>`
        })
        .join('')}</ul>`
    : `<p class="hint">${a.stm < 3 ? copy.tooShort : copy.noMatch}</p>`
  // Rendered here rather than stored, so it needs no analyzer version bump.
  const pattern = `<figure class="set pattern"><figcaption><h2>${copy.patternHeading}</h2></figcaption><div class="diagram">${renderDiagram(
    a.netEffect, NO_MASK, 'full', copy.patternLabel(a.canonical)
  )}</div></figure>`
  const head = opts.showCanonical === false ? '' : `<p class="canonical"><code>${esc(a.moves)}${closing}</code></p>`
  return `
    ${head}
    <dl class="facts">
      <div><dt>${copy.lengthLabel}</dt><dd>${copy.length(a.stm)}</dd></div>
      <div><dt>${copy.setsLabel}</dt><dd>${(a.sets.length > 0) ? a.sets.map((s) => `<a href="${setPath(prefix, setLabel(s.id))}">${esc(setLabel(s.id))}</a>`).join(', ') : copy.noSets}</dd></div>
      <div><dt>${copy.analyzerLabel}</dt><dd>${copy.analyzerVersion(a.analyzerVersion)}</dd></div>
    </dl>
    ${
      // Set members are rarely pretty patterns, so their pattern starts folded away;
      // it's still handy for seeing which case an alg leaves you in.
      (a.sets.length > 0)
        ? `${sets}<details class="pattern-toggle"><summary>${copy.showPattern}</summary>${pattern}</details>`
        : `<div class="diagrams">${pattern}${sets}</div>`
    }`
}

/**
 * What the submit page offers for an alg it has analyzed: a link to its page when it
 * already has one, otherwise a submit button (the default) and a quieter link to the
 * alg's page without submitting it. `undefined` status means the check is in flight.
 */
export interface AlgStatus {
  exists: boolean
  canSubmit: boolean
  /** The ids of the cases the alg is in that already exist, by set id, with their names and what their URLs spell, by `${setId}/${caseId}`. A case that doesn't exist yet (an F2L case no alg has) has no id, and no link. */
  cases?: Record<string, string> | undefined
  caseNames?: Record<string, string> | undefined
  caseUrls?: Record<string, string> | undefined
}

export function submitActionsHtml (canonical: string, status: AlgStatus | undefined): string {
  const page = esc(algPath(canonical))
  if (status == null) return `<p class="hint">${submitPage.checking}</p>`
  if (status.exists) {
    return `<p>${submitPage.exists}</p><p class="actions"><a class="button" href="${page}">${submitPage.goToPage}</a></p>`
  }
  if (!status.canSubmit) {
    return `<p>${submitPage.unsubmitted} <span class="hint">${submitPage.submittingDisabled}</span></p><p class="actions"><a href="${page}">${submitPage.viewWithoutSubmitting}</a></p>`
  }
  return `<p>${submitPage.unsubmitted}</p>
    <form method="post" action="${page}" class="actions">
      <input type="hidden" name="intent" value="create">
      <button type="submit">${submitPage.submitAlg}</button>
      <a class="secondary" href="${page}">${submitPage.viewWithoutSubmitting}</a>
    </form>`
}
