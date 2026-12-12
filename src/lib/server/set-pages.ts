// Reading and writing set pages: a set's name, aliases and community text,
// revised together as one record. Every function takes the SQL client, so admin
// scripts can reuse them outside Astro.
import type postgres from 'postgres'
import { ALG_SETS, type AlgSetDefinition } from '../analyzer/sets'
import { isCanonicalSlug, methodKey, methodNameFromSlug } from '../method-names'
import { isPageId } from '../page-ids'
import { allNames } from '../case-names'
import { decodeSegment } from '../case-urls'
import { EMPTY_SET_RECORD, sameSetRecord, setIdForName, setLabel, setNameClash, type SetRecord } from '../set-names'
import type { EditorHashes } from './algs'
import { nameTakenAsId, registerPageIds } from './page-ids'
import { onlyRow } from './pg'
import { revisionSize } from './case-pages'
import { affectedSetIds, applyAddresses, lockSetNames, type SetAddressClash } from './case-addresses'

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

/** What every set is shown as and its URL spells, by set id: its community name, or else the name it was built with. */
export async function setLabels (sql: Sql): Promise<Map<string, string>> {
  const names = await setNames(sql)
  return new Map(ALG_SETS.map((s) => [s.id, setLabel(s.id, names.get(s.id))]))
}

/** The current name of every set that has one, by set id. */
export async function setNames (sql: Sql): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  for (const [id, r] of await setRecords(sql)) if (r.name !== null) names.set(id, r.name)
  return names
}

/**
 * Every set's names, by set id: its community name and aliases, then the name it
 * was built with, which stays one of its addresses and which no other set may
 * take (see "Page ids" in docs/design-spec.md).
 */
export function setNameRecords (records: ReadonlyMap<string, Pick<SetRecord, 'name' | 'aliases'>>): Array<[setId: string, record: Pick<SetRecord, 'name' | 'aliases'>]> {
  return ALG_SETS.map((s) => {
    const r = records.get(s.id)
    return [s.id, { name: r?.name ?? null, aliases: [...(r?.aliases ?? []), s.name] }]
  })
}

/** The set whose name or alias is `name` (an underscore counting as a space), by `setIdForName`. */
export async function findSetIdByName (sql: Sql, name: string): Promise<string | undefined> {
  return setIdForName(name, setNameRecords(await setRecords(sql)))
}

/** How a `/set/<segment>` path reached a set: by its id, by its name as the set spells it, by another spelling of that name (`respelled`), or by an alias or the name it was built with. */
export type SetHow = 'id' | 'canonical' | 'respelled' | 'alias'

/**
 * The set a raw `/set/<segment>` path segment leads to: its id, else a name or
 * alias, decoded exactly once as on a method page. A page is served in place
 * whichever it was reached by, with a canonical link to its name's URL; only
 * another spelling of the name it's shown by (`respelled`) is redirected, as a
 * method's is.
 */
export async function setForSegment (sql: Sql, segment: string): Promise<{ set: AlgSetDefinition, how: SetHow } | undefined> {
  const byId = (id: string): AlgSetDefinition | undefined => ALG_SETS.find((s) => s.id === id)
  const decoded = decodeSegment(segment)
  const exact = decoded !== undefined && isPageId(decoded) ? byId(decoded) : undefined
  if (exact !== undefined) return { set: exact, how: 'id' }
  const requested = methodNameFromSlug(segment)
  if (requested === undefined || requested === '') return undefined
  const records = await setRecords(sql)
  const set = byId(setIdForName(requested, setNameRecords(records)) ?? '')
  if (set === undefined) return undefined
  const shownAs = setLabel(set.id, records.get(set.id)?.name)
  if (methodKey(requested) !== methodKey(shownAs)) return { set, how: 'alias' }
  return { set, how: isCanonicalSlug(segment, shownAs) ? 'canonical' : 'respelled' }
}

export type SaveSetResult =
  | { ok: true, id: number }
  | { ok: false, reason: 'conflict' | 'unchanged' }
  | { ok: false, reason: 'nameTaken', name: string, setId: string }
  | { ok: false, reason: 'idTaken', name: string, id: string }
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
    const clash = setNameClash(args.record, args.setId, setNameRecords(records))
    if (clash !== undefined) return { ok: false, reason: 'nameTaken', name: clash.name, setId: clash.setId } as const
    // A name can't be a page's id, since an id URL would be read as the name. Checked on every save and restore.
    const asId = await nameTakenAsId(tx, allNames(args.record), args.setId)
    if (asId !== undefined) return { ok: false, reason: 'idTaken', ...asId } as const
    await lockSetNames(tx, affectedSetIds(args.setId))
    const was = latest ?? EMPTY_SET_RECORD
    if (was.name !== args.record.name || was.aliases.length !== args.record.aliases.length || was.aliases.some((a, i) => a !== args.record.aliases[i])) {
      const address = await applyAddresses(tx, { kind: 'set', setId: args.setId, record: args.record })
      if (address !== undefined) return { ok: false, reason: 'addressClash', clash: address } as const
    }
    if (page == null) await registerPageIds(tx, 'set', [args.setId])
    page ??= onlyRow(await tx<Array<{ id: number }>>`insert into set_pages (set_id) values (${args.setId}) returning id`)
    const row = onlyRow(await tx<Array<{ id: number }>>`
      insert into revisions (set_page_id, name, aliases, body, summary, kind, restores_revision_id, ip_hash, ip_prefix_hash)
      values (${page.id}, ${args.record.name}, ${args.record.aliases}, ${args.record.body}, ${args.summary}, ${args.kind}, ${args.restoresRevisionId ?? null},
              ${args.editor.ipHash}, ${args.editor.prefixHash})
      returning id`)
    return { ok: true, id: row.id } as const
  })
}
