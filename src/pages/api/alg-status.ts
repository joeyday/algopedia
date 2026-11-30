// GET /api/alg-status?alg=<any spelling> → { exists, canSubmit } for the submit page's
// live check of whether an alg already has a page.
import type { APIRoute } from "astro";
import { analyze } from "../../lib/analyzer";
import { sql } from "../../lib/server/db";
import { algExists } from "../../lib/server/algs";
import { editingDisabled } from "../../lib/server/policy";
import type { AlgStatus } from "../../lib/ui/analysis-html";

export const GET: APIRoute = async ({ url }) => {
  const parsed = await analyze(url.searchParams.get("alg") ?? "");
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
  const status: AlgStatus = {
    exists: await algExists(sql, parsed.analysis.canonical),
    canSubmit: !editingDisabled(),
  };
  return Response.json(status, { headers: { "cache-control": "no-store" } });
};
