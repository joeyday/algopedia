// Reading and writing methods: a method's name, the alg sets it uses and its
// community text, revised together as one record. Every function takes the SQL
// client, so admin scripts can reuse them outside Astro.
import type postgres from 'postgres'
import { allMethodNames, methodKey, methodNameClash, sameMethodRecord, type MethodRecord } from '../method-names'
import type { EditorHashes } from './algs'
import { idLookalike } from '../page-ids'
import { assignPageId, nameTakenAsId } from './page-ids'
import { onlyRow } from './pg'
import { revisionSize } from './case-pages'

type Sql = postgres.Sql | postgres.TransactionSql

export interface MethodRevisionRow extends MethodRecord {
  id: number
  method_id: number
  created_at: Date
  summary: string
  kind: 'create' | 'edit' | 'revert'
  restores_revision_id: number | null
}

/** A method as it is now. */
export interface CurrentMethod extends MethodRecord {
  id: number
  /** The method's page id, which it keeps whatever its name becomes. */
  pageId: string
  revisionId: number
}

const COLUMNS = 'id, method_id, created_at, method_puzzle_id as "puzzleId", name, aliases, set_ids as "setIds", body, summary, kind, restores_revision_id'

/** Every method's current record, sorted by name. There are only a handful of methods. */
export async function currentMethods (sql: Sql): Promise<CurrentMethod[]> {
  const rows = await sql<CurrentMethod[]>`
    select distinct on (r.method_id) r.method_id as id, m.page_id as "pageId", r.id as "revisionId", r.method_puzzle_id as "puzzleId", r.name, r.aliases, r.set_ids as "setIds", r.body
    from revisions r join methods m on m.id = r.method_id
    order by r.method_id, r.id desc` // qualified, since the output column "id" is the method's
  return rows.sort((a, b) => a.name.localeCompare(b.name))
}

/** The methods of a puzzle, as they are now, by name. */
export const methodsOfPuzzle = (methods: readonly CurrentMethod[], puzzleId: number): CurrentMethod[] => methods.filter((m) => m.puzzleId === puzzleId)

/** The method with this page id, as it is now. */
export async function findMethodByPageId (sql: Sql, pageId: string): Promise<CurrentMethod | undefined> {
  return (await currentMethods(sql)).find((m) => m.pageId === pageId)
}

export type FoundMethod =
  | { kind: 'current', method: CurrentMethod }
  | { kind: 'alias' | 'renamed', method: CurrentMethod, via: string }

/**
 * The method a name leads to on a puzzle: the one on it called that now, or the
 * one with that alias, or else the one that most recently had that name or alias
 * there, so a method that was moved to another puzzle still leads to its page.
 * `via` is that alias or old name, spelled as the method spells it.
 */
export async function findMethod (sql: Sql, puzzleId: number, name: string): Promise<FoundMethod | undefined> {
  const all = await currentMethods(sql)
  const methods = methodsOfPuzzle(all, puzzleId)
  const key = methodKey(name)
  const now = methods.find((m) => methodKey(m.name) === key)
  if (now !== undefined) return { kind: 'current', method: now }
  for (const m of methods) {
    const via = m.aliases.find((a) => methodKey(a) === key)
    if (via !== undefined) return { kind: 'alias', method: m, via }
  }
  const past = await sql<Array<{ method_id: number, name: string }>>`
    select r.method_id, n.name from revisions r, unnest(r.name || r.aliases) as n (name)
    where r.method_id is not null and r.method_puzzle_id = ${puzzleId}
    group by r.method_id, n.name order by max(r.id) desc`
  const was = past.find((r) => methodKey(r.name) === key)
  const method = was !== undefined ? all.find((m) => m.id === was.method_id) : undefined
  return method !== undefined && was !== undefined ? { kind: 'renamed', method, via: was.name } : undefined
}

export async function getMethodRevision (sql: Sql, methodId: number, id: number): Promise<MethodRevisionRow | undefined> {
  if (!Number.isSafeInteger(id)) return undefined
  const [row] = await sql<MethodRevisionRow[]>`select ${sql.unsafe(COLUMNS)} from revisions where method_id = ${methodId} and id = ${id}`
  return row
}

export async function previousMethodRevision (sql: Sql, methodId: number, id: number): Promise<MethodRevisionRow | undefined> {
  const [row] = await sql<MethodRevisionRow[]>`select ${sql.unsafe(COLUMNS)} from revisions where method_id = ${methodId} and id < ${id} order by id desc limit 1`
  return row
}

export async function methodHistory (sql: Sql, methodId: number): Promise<Array<Omit<MethodRevisionRow, 'body' | 'aliases' | 'setIds'> & { size: number }>> {
  return await sql`select id, method_id, created_at, name, summary, kind, restores_revision_id, ${sql.unsafe(revisionSize('revisions'))} as size
             from revisions where method_id = ${methodId} order by id desc limit 500`
}

export type SaveMethodResult =
  | { ok: true, id: number, methodId: number }
  | { ok: false, reason: 'conflict' | 'unchanged' }
  | { ok: false, reason: 'nameTaken', name: string, otherName: string }
  | { ok: false, reason: 'idTaken', name: string, id: string }

/**
 * Write a new revision of a method's whole record. With no `methodId` it
 * creates the method, and its first revision is a 'create'. `baseRevisionId`
 * is the revision the editor started from; if someone else saved since, it
 * fails with "conflict". Names are unique among a puzzle's methods, but
 * a method may move to another puzzle, so writers to any method take turns.
 */
export async function saveMethodRevision (
  sql: postgres.Sql,
  args: {
    methodId?: number | undefined
    baseRevisionId: number
    record: MethodRecord
    summary: string
    kind: 'create' | 'edit' | 'revert'
    restoresRevisionId?: number | undefined
    editor: EditorHashes
  }
): Promise<SaveMethodResult> {
  return await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended('method-names', 0))`
    const methods = await currentMethods(tx)
    if (args.methodId !== undefined) {
      const latest = methods.find((m) => m.id === args.methodId)
      if (latest?.revisionId !== args.baseRevisionId) return { ok: false, reason: 'conflict' } as const
      if (sameMethodRecord(latest, args.record)) return { ok: false, reason: 'unchanged' } as const
    }
    const clash = methodNameClash(args.record, args.methodId, methodsOfPuzzle(methods, args.record.puzzleId).map((m) => [m.id, m]))
    if (clash !== undefined) {
      const otherName = methods.find((m) => m.id === clash.id)?.name ?? clash.name
      return { ok: false, reason: 'nameTaken', name: clash.name, otherName } as const
    }
    // A name can't be a page's id, since an id URL would be read as the name.
    const asId = await nameTakenAsId(tx, allMethodNames(args.record))
    if (asId !== undefined) return { ok: false, reason: 'idTaken', ...asId } as const
    const methodId = args.methodId ?? onlyRow(await tx<Array<{ id: number }>>`insert into methods (page_id) values (${await assignPageId(tx, 'method', undefined, allMethodNames(args.record).flatMap((n) => idLookalike(n) ?? []))}) returning id`).id
    const row = onlyRow(await tx<Array<{ id: number }>>`
      insert into revisions (method_id, method_puzzle_id, name, aliases, set_ids, body, summary, kind, restores_revision_id, ip_hash, ip_prefix_hash)
      values (${methodId}, ${args.record.puzzleId}, ${args.record.name}, ${args.record.aliases}, ${args.record.setIds}, ${args.record.body}, ${args.summary}, ${args.kind},
              ${args.restoresRevisionId ?? null}, ${args.editor.ipHash}, ${args.editor.prefixHash})
      returning id`)
    return { ok: true, id: row.id, methodId } as const
  })
}
