// Reading and writing algs and their revisions. Every function takes the SQL
// client, so admin scripts can reuse them outside Astro.
import type postgres from 'postgres'
import { ANALYZER_VERSION, analyze, type Analysis } from '../analyzer'
import { revisionSize } from './case-pages'
import { assignPageId, registerPageIds } from './page-ids'
import { onlyRow } from './pg'

type Sql = postgres.Sql | postgres.TransactionSql

export interface AlgRow { id: number, page_id: string, canonical: string, created_at: Date, analysis: Analysis, analyzer_version: number }
export interface RevisionRow {
  id: number
  alg_id: number
  created_at: Date
  body: string
  summary: string
  kind: 'create' | 'edit' | 'revert'
  restores_revision_id: number | null
}
/** A change to any page: an alg (`canonical` set), a case (`set_id` and `case_id` set), a set (only `set_id` set) or a method (`method_id` set). */
export interface RecentChange extends Omit<RevisionRow, 'body' | 'alg_id'> {
  alg_id: number | null
  canonical: string | null
  case_page_id: number | null
  set_page_id: number | null
  method_id: number | null
  set_id: string | null
  case_id: string | null
  name: string | null
  size: number
  prev_size: number | null
}
export interface EditorHashes { ipHash: Buffer | null, prefixHash: Buffer | null }

const REVISION_COLUMNS = 'id, alg_id, created_at, body, summary, kind, restores_revision_id'

/** Whether an alg (by canonical form) already has a page. Cheaper than findAlg: no reanalysis. */
export async function algExists (sql: Sql, canonical: string): Promise<boolean> {
  return (await sql`select 1 from algs where canonical = ${canonical}`).length > 0
}

export async function findAlg (sql: Sql, canonical: string): Promise<AlgRow | undefined> {
  const [row] = await sql<AlgRow[]>`select id, page_id, canonical, created_at, analysis, analyzer_version from algs where canonical = ${canonical}`
  if ((row != null) && row.analyzer_version < ANALYZER_VERSION) return await reanalyze(sql, row)
  return row
}

/** The alg with this page id (see ./page-ids), reanalyzed if its cached analysis is old. */
export async function findAlgByPageId (sql: Sql, pageId: string): Promise<AlgRow | undefined> {
  const [row] = await sql<AlgRow[]>`select id, page_id, canonical, created_at, analysis, analyzer_version from algs where page_id = ${pageId}`
  if ((row != null) && row.analyzer_version < ANALYZER_VERSION) return await reanalyze(sql, row)
  return row
}

/** Recompute a cached analysis with the current analyzer. Deterministic, so always safe. */
export async function reanalyze<R extends Pick<AlgRow, 'id' | 'canonical'>> (sql: Sql, row: R): Promise<R & Pick<AlgRow, 'analysis' | 'analyzer_version'>> {
  const r = await analyze(row.canonical)
  if (!r.ok) throw new Error(`Stored alg no longer parses: ${row.canonical}: ${r.error}`)
  if (r.analysis.canonical !== row.canonical) {
    // A change to canonical notation would change page identity; that needs a deliberate migration.
    throw new Error(`Canonical form changed: ${row.canonical} → ${r.analysis.canonical}`)
  }
  // A case that only reanalysis finds (an unlisted set's) is a page from now on, as one found by createAlg is.
  await registerPageIds(sql, 'case', r.analysis.sets.map((x) => x.caseId))
  await sql`update algs set analysis = ${sql.json(r.analysis)}, analyzer_version = ${ANALYZER_VERSION}, analyzed_at = now() where id = ${row.id}`
  return { ...row, analysis: r.analysis, analyzer_version: ANALYZER_VERSION }
}

/** Add an alg (the server's analysis is the official one). Returns the existing alg if it's already here. */
export async function createAlg (sql: postgres.Sql, analysis: Analysis, editor: EditorHashes): Promise<{ alg: AlgRow, created: boolean }> {
  return await sql.begin(async (tx) => {
    // The ids of the cases it solves are recorded (an unlisted set's cases only exist as algs solve them), and
    // the alg takes an id; if it turns out to be there already, the id it took was never any page's, and is freed.
    await registerPageIds(tx, 'case', analysis.sets.map((s) => s.caseId))
    const pageId = await assignPageId(tx, 'alg')
    const [inserted] = await tx<AlgRow[]>`
      insert into algs (canonical, page_id, analysis, analyzer_version)
      values (${analysis.canonical}, ${pageId}, ${tx.json(analysis)}, ${analysis.analyzerVersion})
      on conflict (canonical) do nothing
      returning id, page_id, canonical, created_at, analysis, analyzer_version`
    if (inserted == null) {
      await tx`delete from pages where id = ${pageId}`
      const existing = await findAlg(tx, analysis.canonical)
      if (existing === undefined) throw new Error(`Inserting ${analysis.canonical} conflicted, but it can't be found.`)
      return { alg: existing, created: false }
    }
    await tx`
      insert into revisions (alg_id, body, summary, kind, ip_hash, ip_prefix_hash)
      values (${inserted.id}, '', 'Added this alg', 'create', ${editor.ipHash}, ${editor.prefixHash})`
    return { alg: inserted, created: true }
  })
}

export async function latestRevision (sql: Sql, algId: number): Promise<RevisionRow | undefined> {
  const [row] = await sql<RevisionRow[]>`select ${sql.unsafe(REVISION_COLUMNS)} from revisions where alg_id = ${algId} order by id desc limit 1`
  return row
}

export async function getRevision (sql: Sql, algId: number, id: number): Promise<RevisionRow | undefined> {
  const [row] = await sql<RevisionRow[]>`select ${sql.unsafe(REVISION_COLUMNS)} from revisions where alg_id = ${algId} and id = ${id}`
  return row
}

export async function previousRevision (sql: Sql, algId: number, id: number): Promise<RevisionRow | undefined> {
  const [row] = await sql<RevisionRow[]>`select ${sql.unsafe(REVISION_COLUMNS)} from revisions where alg_id = ${algId} and id < ${id} order by id desc limit 1`
  return row
}

export async function history (sql: Sql, algId: number): Promise<Array<Omit<RevisionRow, 'body'> & { size: number }>> {
  return await sql`select id, alg_id, created_at, summary, kind, restores_revision_id, length(body)::int as size
             from revisions where alg_id = ${algId} order by id desc limit 500`
}

export async function recentChanges (sql: Sql, limit = 100): Promise<RecentChange[]> {
  const size = (t: string): postgres.PendingQuery<postgres.Row[]> => sql.unsafe(revisionSize(t))
  return await sql<RecentChange[]>`
    select r.id, r.alg_id, r.case_page_id, r.set_page_id, r.method_id, r.created_at, r.summary, r.kind, r.restores_revision_id,
           a.canonical, coalesce(c.set_id, s.set_id) as set_id, c.case_id, r.name, ${size('r')} as size,
           case
             when r.alg_id is not null
               then (select ${size('p')} from revisions p where p.alg_id = r.alg_id and p.id < r.id order by p.id desc limit 1)
             when r.case_page_id is not null
               then (select ${size('p')} from revisions p where p.case_page_id = r.case_page_id and p.id < r.id order by p.id desc limit 1)
             when r.set_page_id is not null
               then (select ${size('p')} from revisions p where p.set_page_id = r.set_page_id and p.id < r.id order by p.id desc limit 1)
             else (select ${size('p')} from revisions p where p.method_id = r.method_id and p.id < r.id order by p.id desc limit 1)
           end as prev_size
    from revisions r left join algs a on a.id = r.alg_id left join case_pages c on c.id = r.case_page_id
         left join set_pages s on s.id = r.set_page_id
    order by r.id desc limit ${limit}`
}

/**
 * Write a new revision. Fails with "conflict" if someone else saved since
 * `baseRevisionId`, so nobody silently overwrites another edit.
 */
export async function saveRevision (
  sql: postgres.Sql,
  args: { algId: number, baseRevisionId: number, body: string, summary: string, kind: 'edit' | 'revert', restoresRevisionId?: number, editor: EditorHashes }
): Promise<{ ok: true, id: number } | { ok: false, reason: 'conflict' | 'unchanged' }> {
  return await sql.begin(async (tx) => {
    await tx`select id from algs where id = ${args.algId} for update` // serialize writers per alg
    const latest = await latestRevision(tx, args.algId)
    if (latest?.id !== args.baseRevisionId) return { ok: false, reason: 'conflict' } as const
    if (latest.body === args.body) return { ok: false, reason: 'unchanged' } as const
    const row = onlyRow(await tx<Array<{ id: number }>>`
      insert into revisions (alg_id, body, summary, kind, restores_revision_id, ip_hash, ip_prefix_hash)
      values (${args.algId}, ${args.body}, ${args.summary}, ${args.kind}, ${args.restoresRevisionId ?? null},
              ${args.editor.ipHash}, ${args.editor.prefixHash})
      returning id`)
    return { ok: true, id: row.id } as const
  })
}

/** IP hashes are personal data, so they're cleared after about 30 days. Cheap enough to run on every write. */
export async function purgeOldIpHashes (sql: Sql): Promise<void> {
  await sql`update revisions set ip_hash = null, ip_prefix_hash = null
            where ip_hash is not null and created_at < now() - interval '30 days'`
}

export async function recentWritesFrom (sql: Sql, ipHash: Buffer, kind: 'create' | 'any', minutes: number): Promise<number> {
  const row = onlyRow(await sql<Array<{ n: number }>>`
    select count(*)::int as n from revisions
    where ip_hash = ${ipHash} and created_at > now() - make_interval(mins => ${minutes})
      and (${kind} = 'any' or kind = 'create')`)
  return row.n
}
