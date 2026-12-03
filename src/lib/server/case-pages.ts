// Reading and writing case pages: a case's canonical name, aliases and
// community text, revised together as one record. Every function takes the SQL
// client, so admin scripts can reuse them outside Astro.
import type postgres from 'postgres'
import { EMPTY_CASE_RECORD, allNames, nameClash, sameRecord, type CaseRecord } from '../case-names'
import {
  caseKey, caseNameProblem, caseUrlNames, findCaseByName, pastShortForms, shortFormClash, shortForms,
  type CaseNameProblem, type FoundCase, type NamedRevision, type ShortFormClash
} from '../case-urls'
import { findSet, knownCaseIds } from './cases'
import type { EditorHashes } from './algs'
import { onlyRow } from './pg'

type Sql = postgres.Sql | postgres.TransactionSql

export interface CaseRevisionRow extends CaseRecord {
  id: number
  case_page_id: number
  created_at: Date
  summary: string
  kind: 'create' | 'edit' | 'revert'
  restores_revision_id: number | null
}

/** A revision's size for history and recent changes: its text plus its names and set ids. Works for every kind of page. */
export const revisionSize = (t: string): string =>
  `(length(${t}.body) + coalesce(length(${t}.name), 0) + coalesce(length(array_to_string(${t}.aliases, '')), 0) +
    coalesce(length(array_to_string(${t}.set_ids, '')), 0))::int`

const COLUMNS = 'id, case_page_id, created_at, name, aliases, body, summary, kind, restores_revision_id'

export async function findCasePage (sql: Sql, setId: string, caseId: string): Promise<{ id: number } | undefined> {
  const [row] = await sql<Array<{ id: number }>>`select id from case_pages where set_id = ${setId} and case_id = ${caseId}`
  return row
}

export async function latestCaseRevision (sql: Sql, pageId: number): Promise<CaseRevisionRow | undefined> {
  const [row] = await sql<CaseRevisionRow[]>`select ${sql.unsafe(COLUMNS)} from revisions where case_page_id = ${pageId} order by id desc limit 1`
  return row
}

export async function getCaseRevision (sql: Sql, pageId: number, id: number): Promise<CaseRevisionRow | undefined> {
  if (!Number.isSafeInteger(id)) return undefined
  const [row] = await sql<CaseRevisionRow[]>`select ${sql.unsafe(COLUMNS)} from revisions where case_page_id = ${pageId} and id = ${id}`
  return row
}

export async function previousCaseRevision (sql: Sql, pageId: number, id: number): Promise<CaseRevisionRow | undefined> {
  const [row] = await sql<CaseRevisionRow[]>`select ${sql.unsafe(COLUMNS)} from revisions where case_page_id = ${pageId} and id < ${id} order by id desc limit 1`
  return row
}

export async function caseHistory (sql: Sql, pageId: number): Promise<Array<Omit<CaseRevisionRow, 'body' | 'aliases'> & { size: number }>> {
  return await sql`select id, case_page_id, created_at, name, summary, kind, restores_revision_id, ${sql.unsafe(revisionSize('revisions'))} as size
             from revisions where case_page_id = ${pageId} order by id desc limit 500`
}

/** The current record of every case in the set that has one, by case id. */
export async function caseRecords (sql: Sql, setId: string): Promise<Map<string, CaseRecord>> {
  const rows = await sql<Array<CaseRecord & { case_id: string }>>`
    select distinct on (c.id) c.case_id, r.name, r.aliases, r.body
    from case_pages c join revisions r on r.case_page_id = c.id
    where c.set_id = ${setId} order by c.id, r.id desc`
  return new Map(rows.map(({ case_id: caseId, ...r }) => [caseId, r]))
}

/** Current canonical names of the given cases, keyed by `${setId}/${caseId}`. Cases with no name are left out. */
export async function caseNames (sql: Sql, cases: Array<{ setId: string, caseId: string }>): Promise<Map<string, string>> {
  if (cases.length === 0) return new Map()
  const rows = await sql<Array<{ set_id: string, case_id: string, name: string | null }>>`
    select distinct on (c.id) c.set_id, c.case_id, r.name
    from case_pages c join revisions r on r.case_page_id = c.id
    where (c.set_id, c.case_id) in (select * from unnest(${cases.map((c) => c.setId)}::text[], ${cases.map((c) => c.caseId)}::text[]))
    order by c.id, r.id desc`
  const names = new Map<string, string>()
  for (const r of rows) if (r.name !== null) names.set(`${r.set_id}/${r.case_id}`, r.name)
  return names
}

/** The names a set goes by now, its name and aliases (never its id): the prefixes that case names can drop. */
export async function setPrefixes (sql: Sql, setId: string): Promise<string[]> {
  const [r] = await sql<Array<{ name: string | null, aliases: string[] }>>`
    select r.name, r.aliases from set_pages s join revisions r on r.set_page_id = s.id
    where s.set_id = ${setId} order by r.id desc limit 1`
  return r !== undefined ? allNames(r) : []
}

/**
 * The case of a set that a name or short form leads to, by `findCaseByName`:
 * one that has it now, else the one that most recently had it. Only cases with
 * a record have names.
 */
export async function findCase (sql: Sql, setId: string, name: string): Promise<FoundCase | undefined> {
  const records = await caseRecords(sql, setId)
  const prefixes = await setPrefixes(sql, setId)
  const found = findCaseByName(name, records, [], prefixes)
  if (found !== undefined) return found
  const past = await sql<Array<{ caseId: string, name: string }>>`
    select c.case_id as "caseId", n.name from case_pages c
    join revisions r on r.case_page_id = c.id, unnest(array_remove(array_prepend(r.name, r.aliases), null)) as n (name)
    where c.set_id = ${setId}
    group by c.case_id, n.name order by max(r.id) desc`
  const caseRevisions = await sql<Array<NamedRevision & { caseId: string }>>`
    select c.case_id as "caseId", r.id::int as id, r.name, r.aliases
    from case_pages c join revisions r on r.case_page_id = c.id where c.set_id = ${setId} order by r.id`
  const setRevisions = await sql<NamedRevision[]>`
    select r.id::int as id, r.name, r.aliases
    from set_pages s join revisions r on r.set_page_id = s.id where s.set_id = ${setId} order by r.id`
  const was = findCaseByName(name, [], past, [], pastShortForms(caseRevisions, setRevisions))
  return was !== undefined && records.has(was.caseId) ? was : undefined
}

/**
 * What every named case of a set goes by in its canonical URL (the short form
 * of its name where it has one), keyed by case id. Pass it to `casePath`.
 */
export async function setCaseUrlNames (sql: Sql, setId: string): Promise<Map<string, string>> {
  const records = await caseRecords(sql, setId)
  const prefixes = await setPrefixes(sql, setId)
  // The set's case ids only matter if there's a short form that might be one.
  const set = [...records.values()].some((r) => r.name !== null && shortForms(r.name, prefixes).length > 0) ? findSet(setId) : undefined
  return caseUrlNames(records, prefixes, set !== undefined ? await knownCaseIds(sql, set) : [])
}

/** `setCaseUrlNames` for several sets at once, keyed by `${setId}/${caseId}`. Cases with no name are left out. */
export async function urlNamesOfSets (sql: Sql, setIds: Iterable<string>): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  for (const setId of new Set(setIds)) {
    for (const [caseId, name] of await setCaseUrlNames(sql, setId)) names.set(`${setId}/${caseId}`, name)
  }
  return names
}

/** Current canonical names of every named case, keyed by `${setId}/${caseId}`. */
export async function allCaseNames (sql: Sql): Promise<Map<string, string>> {
  const rows = await sql<Array<{ set_id: string, case_id: string, name: string | null }>>`
    select distinct on (c.id) c.set_id, c.case_id, r.name
    from case_pages c join revisions r on r.case_page_id = c.id
    order by c.id, r.id desc`
  return new Map(rows.flatMap((r) => r.name !== null ? [[`${r.set_id}/${r.case_id}`, r.name] as const] : []))
}

export type SaveCaseResult =
  | { ok: true, id: number }
  | { ok: false, reason: 'conflict' | 'unchanged' }
  | { ok: false, reason: 'nameTaken', name: string, caseId: string }
  | { ok: false, reason: 'shortFormClash', clash: ShortFormClash }
  | { ok: false, reason: 'badName', problem: CaseNameProblem }

/**
 * Write a new revision of a case's whole record, creating the case's page on
 * its first edit. `baseRevisionId` is the revision the editor started from, or
 * 0 for a case with no record yet; if someone else saved since, it fails with
 * "conflict". Names and their short forms must be unique within the set, so
 * writers to one set, and to its set page's names, take turns.
 */
export async function saveCaseRevision (
  sql: postgres.Sql,
  args: {
    setId: string
    caseId: string
    baseRevisionId: number
    record: CaseRecord
    summary: string
    kind: 'edit' | 'revert'
    restoresRevisionId?: number | undefined
    editor: EditorHashes
  }
): Promise<SaveCaseResult> {
  return await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${'case-names:' + args.setId}, 0))`
    let page = await findCasePage(tx, args.setId, args.caseId)
    const latest = (page != null) ? await latestCaseRevision(tx, page.id) : undefined
    if ((latest?.id ?? 0) !== args.baseRevisionId) return { ok: false, reason: 'conflict' } as const
    if (sameRecord(latest ?? EMPTY_CASE_RECORD, args.record)) return { ok: false, reason: 'unchanged' } as const
    // Names are addresses, so every save and restore checks them, not just the edit form.
    const set = findSet(args.setId)
    const otherIds = set !== undefined ? (await knownCaseIds(tx, set)).filter((id) => id !== args.caseId) : []
    const problem = caseNameProblem(args.record, otherIds)
    if (problem !== undefined) return { ok: false, reason: 'badName', problem } as const
    const others = [...(await caseRecords(tx, args.setId))].filter(([id]) => id !== args.caseId)
    const clash = nameClash(args.record, others, caseKey)
    if (clash != null) return { ok: false, reason: 'nameTaken', ...clash } as const
    const short = shortFormClash(args.record, latest ?? EMPTY_CASE_RECORD, others, await setPrefixes(tx, args.setId), otherIds)
    if (short !== undefined) return { ok: false, reason: 'shortFormClash', clash: short } as const
    page ??= onlyRow(await tx<Array<{ id: number }>>`insert into case_pages (set_id, case_id) values (${args.setId}, ${args.caseId}) returning id`)
    const { name, aliases, body } = args.record
    const row = onlyRow(await tx<Array<{ id: number }>>`
      insert into revisions (case_page_id, name, aliases, body, summary, kind, restores_revision_id, ip_hash, ip_prefix_hash)
      values (${page.id}, ${name}, ${aliases}::text[], ${body}, ${args.summary}, ${args.kind}, ${args.restoresRevisionId ?? null},
              ${args.editor.ipHash}, ${args.editor.prefixHash})
      returning id`)
    return { ok: true, id: row.id } as const
  })
}
