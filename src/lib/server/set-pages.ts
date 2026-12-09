// Reading and writing set pages: a set's name, aliases and community text,
// revised together as one record. Every function takes the SQL client, so admin
// scripts can reuse them outside Astro.
import type postgres from 'postgres'
import { ALG_SETS, type AlgSetDefinition } from '../analyzer/sets'
import { methodNameFromSlug } from '../method-names'
import { decodeSegment } from '../case-urls'
import { EMPTY_SET_RECORD, sameSetRecord, setIdForName, setNameClash, type SetRecord } from '../set-names'
import type { EditorHashes } from './algs'
import { onlyRow } from './pg'
import { revisionSize } from './case-pages'
import { affectedSetIds, applyAddresses, lockSetNames, type SetAddressClash } from './case-addresses'

const NO_NAMES = { name: null, aliases: [] }

type Sql = postgres.Sql | postgres.TransactionSql

export interface SetRevisionRow extends SetRecord {
  id: number
  set_page_id: number
  created_at: Date
  summary: string
  kind: 'create' | 'edit' | 'revert'
  restores_revision_id: number | null
}

const COLUMNS = 'id, set_page_id, created_at, name, aliases, body, summary, kind, restores_revision_id'

export async function findSetPage (sql: Sql, setId: string): Promise<{ id: number } | undefined> {
  const [row] = await sql<Array<{ id: number }>>`select id from set_pages where set_id = ${setId}`
  return row
}

export async function latestSetRevision (sql: Sql, pageId: number): Promise<SetRevisionRow | undefined> {
  const [row] = await sql<SetRevisionRow[]>`select ${sql.unsafe(COLUMNS)} from revisions where set_page_id = ${pageId} order by id desc limit 1`
  return row
}

export async function getSetRevision (sql: Sql, pageId: number, id: number): Promise<SetRevisionRow | undefined> {
  if (!Number.isSafeInteger(id)) return undefined
  const [row] = await sql<SetRevisionRow[]>`select ${sql.unsafe(COLUMNS)} from revisions where set_page_id = ${pageId} and id = ${id}`
  return row
}

export async function previousSetRevision (sql: Sql, pageId: number, id: number): Promise<SetRevisionRow | undefined> {
  const [row] = await sql<SetRevisionRow[]>`select ${sql.unsafe(COLUMNS)} from revisions where set_page_id = ${pageId} and id < ${id} order by id desc limit 1`
  return row
}

export async function setHistory (sql: Sql, pageId: number): Promise<Array<Omit<SetRevisionRow, 'body' | 'aliases'> & { size: number }>> {
  return await sql`select id, set_page_id, created_at, name, summary, kind, restores_revision_id, ${sql.unsafe(revisionSize('revisions'))} as size
             from revisions where set_page_id = ${pageId} order by id desc limit 500`
}

/** The current name and aliases of every set that has a record, by set id. There are only a handful of sets. */
export async function setRecords (sql: Sql): Promise<Map<string, Pick<SetRecord, 'name' | 'aliases'>>> {
  const rows = await sql<Array<{ set_id: string, name: string | null, aliases: string[] }>>`
    select distinct on (s.id) s.set_id, r.name, r.aliases
    from set_pages s join revisions r on r.set_page_id = s.id
    order by s.id, r.id desc`
  return new Map(rows.map((r) => [r.set_id, { name: r.name, aliases: r.aliases }]))
}

/** The current name of every set that has one, by set id. */
export async function setNames (sql: Sql): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  for (const [id, r] of await setRecords(sql)) if (r.name !== null) names.set(id, r.name)
  return names
}

/** The set whose id, name or alias is `name` (an underscore counting as a space), by `setIdForName`. */
export async function findSetIdByName (sql: Sql, name: string): Promise<string | undefined> {
  const records = await setRecords(sql)
  return setIdForName(name, ALG_SETS.map((s) => [s.id, records.get(s.id) ?? NO_NAMES] as const))
}

/**
 * The set a raw `/set/<segment>` path segment leads to: its id, else its id in
 * another capitalization (`upper`, which pages redirect with a 301), else a name
 * or alias, decoded exactly once as on a method page.
 */
export async function setForSegment (sql: Sql, segment: string): Promise<{ set: AlgSetDefinition, upper: boolean } | undefined> {
  const byId = (id: string): AlgSetDefinition | undefined => ALG_SETS.find((s) => s.id === id)
  const decoded = decodeSegment(segment)
  const exact = decoded !== undefined ? byId(decoded) : undefined
  if (exact !== undefined) return { set: exact, upper: false }
  const upper = decoded !== undefined ? byId(decoded.toUpperCase()) : undefined
  if (upper !== undefined) return { set: upper, upper: true }
  const requested = methodNameFromSlug(segment)
  const named = requested !== undefined && requested !== '' ? await findSetIdByName(sql, requested) : undefined
  const set = named !== undefined ? byId(named) : undefined
  return set !== undefined ? { set, upper: false } : undefined
}

export type SaveSetResult =
  | { ok: true, id: number }
  | { ok: false, reason: 'conflict' | 'unchanged' }
  | { ok: false, reason: 'nameTaken', name: string, setId: string }
  | { ok: false, reason: 'addressClash', clash: SetAddressClash }

/**
 * Write a new revision of a set's whole record, creating the set's page on its
 * first edit. `baseRevisionId` is the revision the editor started from, or 0
 * for a set with no record yet; if someone else saved since, it fails with
 * "conflict". Names and aliases are unique across sets, so writers to any set take turns.
 * New ones also can't make two of the set's cases' addresses (or those of the
 * sets that have its cases as groups) the same, or one an id, so it takes the
 * turn of the writers to those sets' cases too, and brings their addresses up
 * to date in the same transaction.
 */
export async function saveSetRevision (
  sql: postgres.Sql,
  args: {
    setId: string
    baseRevisionId: number
    record: SetRecord
    summary: string
    kind: 'edit' | 'revert'
    restoresRevisionId?: number | undefined
    editor: EditorHashes
  }
): Promise<SaveSetResult> {
  return await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended('set-names', 0))`
    let page = await findSetPage(tx, args.setId)
    const latest = (page != null) ? await latestSetRevision(tx, page.id) : undefined
    if ((latest?.id ?? 0) !== args.baseRevisionId) return { ok: false, reason: 'conflict' } as const
    if (sameSetRecord(latest ?? EMPTY_SET_RECORD, args.record)) return { ok: false, reason: 'unchanged' } as const
    const records = await setRecords(tx)
    const clash = setNameClash(args.record, args.setId, ALG_SETS.map((s) => [s.id, records.get(s.id) ?? NO_NAMES] as const))
    if (clash !== undefined) return { ok: false, reason: 'nameTaken', name: clash.name, setId: clash.setId } as const
    await lockSetNames(tx, affectedSetIds(args.setId))
    const was = latest ?? EMPTY_SET_RECORD
    if (was.name !== args.record.name || was.aliases.length !== args.record.aliases.length || was.aliases.some((a, i) => a !== args.record.aliases[i])) {
      const address = await applyAddresses(tx, { kind: 'set', setId: args.setId, record: args.record })
      if (address !== undefined) return { ok: false, reason: 'addressClash', clash: address } as const
    }
    page ??= onlyRow(await tx<Array<{ id: number }>>`insert into set_pages (set_id) values (${args.setId}) returning id`)
    const row = onlyRow(await tx<Array<{ id: number }>>`
      insert into revisions (set_page_id, name, aliases, body, summary, kind, restores_revision_id, ip_hash, ip_prefix_hash)
      values (${page.id}, ${args.record.name}, ${args.record.aliases}, ${args.record.body}, ${args.summary}, ${args.kind}, ${args.restoresRevisionId ?? null},
              ${args.editor.ipHash}, ${args.editor.prefixHash})
      returning id`)
    return { ok: true, id: row.id } as const
  })
}
