// Reading and writing case pages: a case's canonical name, aliases and
// community text, revised together as one record. Every function takes the SQL
// client, so admin scripts can reuse them outside Astro.
import type postgres from 'postgres'
import { EMPTY_CASE_RECORD, allNames, nameClash, sameRecord, type CaseRecord } from '../case-names'
import { caseKey, caseNameProblem, type CaseNameProblem } from '../case-urls'
import { findSet, knownCaseIds } from './cases'
import { affectedSetIds, applyAddresses, casesAddresses, lockSetNames, type SetAddressClash } from './case-addresses'
import type { EditorHashes } from './algs'
import { nameTakenAsId, registerPageIds } from './page-ids'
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

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

type Naming = Pick<CaseRecord, 'name' | 'aliases'>

/** The current name and aliases of every case with a record in the given sets, by set id and case id; no bodies. */
async function namings (sql: Sql, setIds: string[]): Promise<Map<string, Map<string, Naming>>> {
  const rows = await sql<Array<Naming & { set_id: string, case_id: string }>>`
    select distinct on (c.id) c.set_id, c.case_id, r.name, r.aliases
    from case_pages c join revisions r on r.case_page_id = c.id
    where c.set_id = any(${setIds}::text[]) order by c.id, r.id desc`
  const bySet = new Map<string, Map<string, Naming>>()
  for (const { set_id: setId, case_id: caseId, name, aliases } of rows) {
    const records = bySet.get(setId) ?? new Map<string, Naming>()
    bySet.set(setId, records.set(caseId, { name, aliases }))
  }
  return bySet
}

/**
 * The canonical names of the named cases in some sets (`names`) and what their
 * canonical URLs spell below their set's (`urlNames`: see `setCaseAddresses`),
 * both keyed by `${setId}/${caseId}`. Pass the latter to `casePath`.
 */
export async function caseNaming (sql: Sql, setIds: Iterable<string>): Promise<{ names: Map<string, string>, urlNames: Map<string, string> }> {
  const names = new Map<string, string>()
  const wanted = [...new Set(setIds)]
  if (wanted.length === 0) return { names, urlNames: new Map() }
  for (const [setId, records] of await namings(sql, wanted)) {
    for (const [caseId, r] of records) if (r.name !== null) names.set(`${setId}/${caseId}`, r.name)
  }
  return { names, urlNames: await casesAddresses(sql, wanted) }
}

export type SaveCaseResult =
  | { ok: true, id: number }
  | { ok: false, reason: 'conflict' | 'unchanged' }
  | { ok: false, reason: 'nameTaken', name: string, caseId: string }
  | { ok: false, reason: 'addressClash', clash: SetAddressClash }
  | { ok: false, reason: 'badName', problem: CaseNameProblem }
  | { ok: false, reason: 'idTaken', name: string, id: string }

/**
 * Write a new revision of a case's whole record, creating the case's page on
 * its first edit. `baseRevisionId` is the revision the editor started from, or
 * 0 for a case with no record yet; if someone else saved since, it fails with
 * "conflict". Names and addresses must be unique within the set, so writers to
 * one set, to its set page's names and to the sets whose addresses depend on
 * its cases' names (see `applyAddresses`) take turns. The case's addresses are
 * brought up to date in the same transaction.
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
    await lockSetNames(tx, affectedSetIds(args.setId))
    let page = await findCasePage(tx, args.setId, args.caseId)
    const latest = (page != null) ? await latestCaseRevision(tx, page.id) : undefined
    if ((latest?.id ?? 0) !== args.baseRevisionId) return { ok: false, reason: 'conflict' } as const
    if (sameRecord(latest ?? EMPTY_CASE_RECORD, args.record)) return { ok: false, reason: 'unchanged' } as const
    // Names are addresses, so every save and restore checks them, not just the edit form.
    const set = findSet(args.setId)
    const otherIds = set !== undefined ? (await knownCaseIds(tx, set)).filter((id) => id !== args.caseId) : []
    const problem = caseNameProblem(args.record, otherIds)
    if (problem !== undefined) return { ok: false, reason: 'badName', problem } as const
    // And no name can be the id of any page on the site, not only of another case here.
    const asId = await nameTakenAsId(tx, allNames(args.record), args.caseId)
    if (asId !== undefined) return { ok: false, reason: 'idTaken', ...asId } as const
    const others = [...(await caseRecords(tx, args.setId))].filter(([id]) => id !== args.caseId)
    const taken = nameClash(args.record, others, caseKey)
    if (taken != null) return { ok: false, reason: 'nameTaken', ...taken } as const
    const record = latest ?? EMPTY_CASE_RECORD
    if (record.name !== args.record.name || !sameList(record.aliases, args.record.aliases)) {
      const clash = await applyAddresses(tx, { kind: 'case', setId: args.setId, caseId: args.caseId, record: args.record })
      if (clash !== undefined) return { ok: false, reason: 'addressClash', clash } as const
    }
    if (page == null) await registerPageIds(tx, 'case', [args.caseId])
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
