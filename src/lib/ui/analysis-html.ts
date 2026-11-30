// Renders an analysis result as HTML. Shared by the server (alg pages, ?alg=)
// and the browser (live analysis while typing), so both look identical.
import type { AnalyzeResult } from "../analyzer";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function analysisHtml(result: AnalyzeResult | undefined, opts: { showCanonical?: boolean | undefined; pageLink?: string | undefined } = {}): string {
  if (!result) return `<p class="hint">Type an alg to see what it does.</p>`;
  if (!result.ok) return `<p class="error" role="alert">${esc(result.error)}</p>`;
  const a = result.analysis;
  const closing = a.closingRotation ? ` <span class="closing">[${esc(a.closingRotation)}]</span>` : "";
  const sets = a.sets.length
    ? `<ul class="sets">${a.sets
        .map((s) => `<li class="set"><h3>${esc(s.name)}</h3><div class="diagram">${s.diagram}</div></li>`)
        .join("")}</ul>`
    : `<p class="hint">${
        a.stm < 3
          ? "Too short to belong to an alg set: algs under 3 moves (STM) match none."
          : "Not a clean match for F2L, OLL or PLL."
      }</p>`;
  const head = opts.showCanonical === false ? "" : `<p class="canonical"><code>${esc(a.moves)}${closing}</code></p>`;
  const link = opts.pageLink ? `<p class="page-link"><a href="${esc(opts.pageLink)}">Go to this alg’s page →</a></p>` : "";
  return `
    ${head}
    <dl class="facts">
      <div><dt>Length</dt><dd>${a.stm} STM</dd></div>
      <div><dt>Alg sets</dt><dd>${a.sets.length ? a.sets.map((s) => esc(s.name)).join(", ") : "None"}</dd></div>
      <div><dt>Analyzer</dt><dd>v${a.analyzerVersion}</dd></div>
    </dl>
    ${sets}
    ${link}`;
}
