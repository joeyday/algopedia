// Renders an analysis result as HTML. Shared by the server (alg pages, ?alg=)
// and the browser (live analysis while typing), so both look identical.
import type { AnalyzeResult } from "../analyzer";
import { analysis as copy } from "../../copy";
import { casePath, setPath } from "../alg-url";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function analysisHtml(result: AnalyzeResult | undefined, opts: { showCanonical?: boolean | undefined; pageLink?: string | undefined } = {}): string {
  if (!result) return `<p class="hint">${copy.emptyPrompt}</p>`;
  if (!result.ok) return `<p class="error" role="alert">${esc(result.error)}</p>`;
  const a = result.analysis;
  const closing = a.closingRotation ? ` <span class="closing">[${esc(a.closingRotation)}]</span>` : "";
  const sets = a.sets.length
    ? `<ul class="sets">${a.sets
        .map((s) => {
          const kase = s.caseId
            ? `<a href="${casePath(s.id, s.caseId)}">${esc(copy.caseLink(s.caseId))}</a>`
            : `<span class="hint">${copy.noCase}</span>`;
          return `<li class="set"><h3><a href="${setPath(s.id)}">${esc(s.name)}</a></h3><div class="diagram">${s.diagram}</div><p class="case">${kase}</p></li>`;
        })
        .join("")}</ul>`
    : `<p class="hint">${a.stm < 3 ? copy.tooShort : copy.noMatch}</p>`;
  const head = opts.showCanonical === false ? "" : `<p class="canonical"><code>${esc(a.moves)}${closing}</code></p>`;
  const link = opts.pageLink ? `<p class="page-link"><a href="${esc(opts.pageLink)}">${copy.pageLink}</a></p>` : "";
  return `
    ${head}
    <dl class="facts">
      <div><dt>${copy.lengthLabel}</dt><dd>${copy.length(a.stm)}</dd></div>
      <div><dt>${copy.setsLabel}</dt><dd>${a.sets.length ? a.sets.map((s) => esc(s.name)).join(", ") : copy.noSets}</dd></div>
      <div><dt>${copy.analyzerLabel}</dt><dd>${copy.analyzerVersion(a.analyzerVersion)}</dd></div>
    </dl>
    ${sets}
    ${link}`;
}
