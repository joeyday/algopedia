// Reading and writing puzzles: a puzzle's name, aliases and community text,
// revised together as one record, as a method's are. Every function takes the SQL
// client, so admin scripts can reuse them outside Astro.
import type postgres from 'postgres'
import { SET_PUZZLE_ID } from '../analyzer/sets'
import { decodeSegment } from '../case-urls'
import { idLookalike, isPageId } from '../page-ids'
import {
  allPuzzleNames, puzzleKey, puzzleNameClash, puzzleNameFromSlug, puzzlePath, samePuzzleRecord, type PuzzleRecord
} from '../puzzle-names'
import type { EditorHashes } from './algs'
import { assignPageId, nameTakenAsId } from './page-ids'
import { onlyRow } from './pg'
import { revisionSize } from './case-pages'

type Sql = postgres.Sql | postgres.TransactionSql

export interface PuzzleRevisionRow extends PuzzleRecord {
  id: number
  puzzle_id: number
  created_at: Date
  summary: string
  kind: 'create' | 'edit' | 'revert'
  restores_revision_id: number | null
}

/** A puzzle as it is now. */
export interface CurrentPuzzle extends PuzzleRecord {
  /** The puzzle's row, which methods hold. */
  id: number
  /** The puzzle's page id, which it keeps whatever its name becomes. */
  pageId: string
  revisionId: number
}

const COLUMNS = 'id, puzzle_id, created_at, name, aliases, body, summary, kind, restores_revision_id'

/** Every puzzle's current record, sorted by name. */
export async function currentPuzzles (sql: Sql): Promise<CurrentPuzzle[]> {
  const rows = await sql<CurrentPuzzle[]>`
    select distinct on (r.puzzle_id) r.puzzle_id as id, p.page_id as "pageId", r.id as "revisionId", r.name, r.aliases, r.body
    from revisions r join puzzles p on p.id = r.puzzle_id
    order by r.puzzle_id, r.id desc` // qualified, since the output column "id" is the puzzle's
  return rows.sort((a, b) => a.name.localeCompare(b.name))
}

/** The puzzle with this page id, as it is now. */
export async function findPuzzleByPageId (sql: Sql, pageId: string): Promise<CurrentPuzzle | undefined> {
  return (await currentPuzzles(sql)).find((p) => p.pageId === pageId)
}

/** The puzzle the built-in sets belong to, as it is now. */
export async function setsPuzzle (sql: Sql): Promise<CurrentPuzzle> {
  const puzzle = await findPuzzleByPageId(sql, SET_PUZZLE_ID)
  if (puzzle === undefined) throw new Error(`The puzzle ${SET_PUZZLE_ID}, which the built-in sets belong to, doesn't exist. Run the migrations.`)
  return puzzle
}

/** The path of the puzzle the built-in sets belong to, for the links to their pages (`setPath`, `casePath`). */
export async function setsPuzzlePath (sql: Sql): Promise<string> {
  return puzzlePath((await setsPuzzle(sql)).name)
}

export type FoundPuzzle =
  | { kind: 'current', puzzle: CurrentPuzzle }
  | { kind: 'alias' | 'renamed', puzzle: CurrentPuzzle, via: string }

/**
 * The puzzle a name leads to: the one called that now, or the one with that
 * alias, or else the one that most recently had that name or alias. `via` is
 * that alias or old name, spelled as the puzzle spells it.
 */
export async function findPuzzle (sql: Sql, name: string): Promise<FoundPuzzle | undefined> {
  const puzzles = await currentPuzzles(sql)
  const key = puzzleKey(name)
  const now = puzzles.find((p) => puzzleKey(p.name) === key)
  if (now !== undefined) return { kind: 'current', puzzle: now }
  for (const p of puzzles) {
    const via = p.aliases.find((a) => puzzleKey(a) === key)
    if (via !== undefined) return { kind: 'alias', puzzle: p, via }
  }
  const past = await sql<Array<{ puzzle_id: number, name: string }>>`
    select r.puzzle_id, n.name from revisions r, unnest(r.name || r.aliases) as n (name)
    where r.puzzle_id is not null
    group by r.puzzle_id, n.name order by max(r.id) desc`
  const was = past.find((r) => puzzleKey(r.name) === key)
  const puzzle = was !== undefined ? puzzles.find((p) => p.id === was.puzzle_id) : undefined
  return puzzle !== undefined && was !== undefined ? { kind: 'renamed', puzzle, via: was.name } : undefined
}

/** How a `/puzzle/<segment>` path reached a puzzle: by its page id, or by a name. */
export interface PuzzleForSegment { found: FoundPuzzle, byId: boolean }

/**
 * The puzzle a raw `/puzzle/<segment>` path segment leads to: its page id, else a
 * name or alias, decoded exactly once as on a method page (Astro.params comes
 * back only partly decoded).
 */
export async function puzzleForSegment (sql: Sql, segment: string): Promise<PuzzleForSegment | undefined> {
  const decoded = decodeSegment(segment)
  if (decoded !== undefined && isPageId(decoded)) {
    // An 8-character segment is an id only if a puzzle has it; otherwise it's a name (`pyraminx`, `10x10x10`, or a puzzle called `abcd1234`).
    const puzzle = await findPuzzleByPageId(sql, decoded)
    if (puzzle !== undefined) return { found: { kind: 'current', puzzle }, byId: true }
  }
  const requested = puzzleNameFromSlug(segment)
  if (requested === undefined || requested === '') return undefined
  const found = await findPuzzle(sql, requested)
  return found !== undefined ? { found, byId: false } : undefined
}

export async function getPuzzleRevision (sql: Sql, puzzleId: number, id: number): Promise<PuzzleRevisionRow | undefined> {
  if (!Number.isSafeInteger(id)) return undefined
  const [row] = await sql<PuzzleRevisionRow[]>`select ${sql.unsafe(COLUMNS)} from revisions where puzzle_id = ${puzzleId} and id = ${id}`
  return row
}

export async function previousPuzzleRevision (sql: Sql, puzzleId: number, id: number): Promise<PuzzleRevisionRow | undefined> {
  const [row] = await sql<PuzzleRevisionRow[]>`select ${sql.unsafe(COLUMNS)} from revisions where puzzle_id = ${puzzleId} and id < ${id} order by id desc limit 1`
  return row
}

export async function puzzleHistory (sql: Sql, puzzleId: number): Promise<Array<Omit<PuzzleRevisionRow, 'body' | 'aliases'> & { size: number }>> {
  return await sql`select id, puzzle_id, created_at, name, summary, kind, restores_revision_id, ${sql.unsafe(revisionSize('revisions'))} as size
             from revisions where puzzle_id = ${puzzleId} order by id desc limit 500`
}

export type SavePuzzleResult =
  | { ok: true, id: number, puzzleId: number }
  | { ok: false, reason: 'conflict' | 'unchanged' }
  | { ok: false, reason: 'nameTaken', name: string, otherName: string }
  | { ok: false, reason: 'idTaken', name: string, id: string }

/**
 * Write a new revision of a puzzle's whole record. With no `puzzleId` it creates
 * the puzzle, and its first revision is a 'create'. `baseRevisionId` is the
 * revision the editor started from; if someone else saved since, it fails with
 * "conflict". Names are unique across puzzles, so writers to any puzzle take turns.
 */
export async function savePuzzleRevision (
  sql: postgres.Sql,
  args: {
    puzzleId?: number | undefined
    baseRevisionId: number
    record: PuzzleRecord
    summary: string
    kind: 'create' | 'edit' | 'revert'
    restoresRevisionId?: number | undefined
    editor: EditorHashes
  }
): Promise<SavePuzzleResult> {
  return await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended('puzzle-names', 0))`
    const puzzles = await currentPuzzles(tx)
    if (args.puzzleId !== undefined) {
      const latest = puzzles.find((p) => p.id === args.puzzleId)
      if (latest?.revisionId !== args.baseRevisionId) return { ok: false, reason: 'conflict' } as const
      if (samePuzzleRecord(latest, args.record)) return { ok: false, reason: 'unchanged' } as const
    }
    const clash = puzzleNameClash(args.record, args.puzzleId, puzzles.map((p) => [p.id, p]))
    if (clash !== undefined) {
      const otherName = puzzles.find((p) => p.id === clash.id)?.name ?? clash.name
      return { ok: false, reason: 'nameTaken', name: clash.name, otherName } as const
    }
    // A name can't be a page's id, since an id URL would be read as the name.
    const asId = await nameTakenAsId(tx, allPuzzleNames(args.record))
    if (asId !== undefined) return { ok: false, reason: 'idTaken', ...asId } as const
    const puzzleId = args.puzzleId ?? onlyRow(await tx<Array<{ id: number }>>`insert into puzzles (page_id) values (${await assignPageId(tx, 'puzzle', undefined, allPuzzleNames(args.record).flatMap((n) => idLookalike(n) ?? []))}) returning id`).id
    const row = onlyRow(await tx<Array<{ id: number }>>`
      insert into revisions (puzzle_id, name, aliases, body, summary, kind, restores_revision_id, ip_hash, ip_prefix_hash)
      values (${puzzleId}, ${args.record.name}, ${args.record.aliases}, ${args.record.body}, ${args.summary}, ${args.kind},
              ${args.restoresRevisionId ?? null}, ${args.editor.ipHash}, ${args.editor.prefixHash})
      returning id`)
    return { ok: true, id: row.id, puzzleId } as const
  })
}
