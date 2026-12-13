// GET /api/alg-status?alg=<any spelling> → { exists, canSubmit, cases, caseNames, caseUrls } for
// the submit page's live check of whether an alg already has a page. `cases` are the ids of the
// cases the alg is in that exist, by set id (the browser's analyzer knows the cases only by key),
// and the names and URLs those cases go by, so the preview can link them. Reading never makes a
// case: an F2L case that no alg has yet is left out.
import type { APIRoute } from 'astro'
import { analyze } from '../../lib/analyzer'
import { sql } from '../../lib/server/db'
import { algExists } from '../../lib/server/algs'
import { caseIdsOf } from '../../lib/server/case-ids'
import { caseNaming } from '../../lib/server/case-pages'
import { editingDisabled } from '../../lib/server/policy'
import type { AlgStatus } from '../../lib/ui/analysis-html'

export const GET: APIRoute = async ({ url }) => {
  const parsed = await analyze(url.searchParams.get('alg') ?? '')
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 })
  const ids = await caseIdsOf(sql, parsed.analysis, false)
  const naming = await caseNaming(sql, ids.keys())
  const wanted = new Set([...ids].map(([setId, caseId]) => `${setId}/${caseId}`))
  const only = (m: Map<string, string>): Record<string, string> => Object.fromEntries([...m].filter(([k]) => wanted.has(k)))
  const status: AlgStatus = {
    exists: await algExists(sql, parsed.analysis.canonical),
    canSubmit: !editingDisabled(),
    cases: Object.fromEntries(ids),
    caseNames: only(naming.names),
    caseUrls: only(naming.urlNames)
  }
  return Response.json(status, { headers: { 'cache-control': 'no-store' } })
}
