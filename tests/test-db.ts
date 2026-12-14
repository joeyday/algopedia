// A throwaway Postgres schema for a test suite: the migrations applied afresh,
// then the schema dropped. Every connection of the suite has its search_path
// pinned to that schema, so even after a reconnect nothing reaches real tables.
// Schemas left by a crashed run are dropped, once they're an hour old, by the next.
import { readdirSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import type postgres from 'postgres'
import { SET_PUZZLE_ID } from '../src/lib/analyzer/sets'
import { connect } from '../src/lib/server/pg'

export interface TestDb {
  schema: string
  sql: postgres.Sql<{ bigint: number }>
  admin: postgres.Sql<{ bigint: number }>
  drop: () => Promise<void>
}

/** The whole of a name this module gives a schema, with when it was made. Anything else is someone's, and left alone. */
const generated = (suite: string): RegExp => new RegExp(`^test_${suite}_(\\d{13})_[0-9a-f]{6}$`)

/** `before` stops short of the first migration whose name sorts at or after it, for tests of a migration itself. */
export async function createTestDb (url: string, suite: string, before?: string): Promise<TestDb> {
  const stamp = Date.now()
  const schema = `test_${suite}_${stamp}_${randomBytes(3).toString('hex')}`
  const admin = connect(url, { max: 1 })
  // An extension is installed once per database, whatever the schema, so it has
  // to live where every suite can see it, not in whichever suite migrates first.
  await admin.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended('test-extensions', 0))`
    await tx`create extension if not exists unaccent with schema public`
    const [at] = await tx<Array<{ s: string }>>`select n.nspname as s from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'unaccent'`
    if (at !== undefined && generated('[a-z]+').test(at.s)) await tx`alter extension unaccent set schema public`
  })
  // Leftovers of crashed runs: only this suite's schemas, and only old ones.
  const found = await admin<Array<{ schema_name: string }>>`select schema_name from information_schema.schemata`
  for (const { schema_name: name } of found) {
    const made = generated(suite).exec(name)?.[1]
    if (made !== undefined && Number(made) < stamp - 3_600_000) await admin`drop schema ${admin(name)} cascade`
  }
  await admin`create schema ${admin(schema)}`
  const sql = connect(url, { max: 1, searchPath: `${schema},public` })
  const dir = new URL('../db/migrations/', import.meta.url)
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql') && (before === undefined || n < before)).sort()) await sql.unsafe(readFileSync(new URL(f, dir), 'utf8'))
  const drop = async (): Promise<void> => {
    await sql.end()
    await admin`drop schema if exists ${admin(schema)} cascade`
    await admin.end()
  }
  return { schema, sql, admin, drop }
}

/** The row of the 3×3×3 in `puzzles`: migration 012 inserts it first in the schema's own sequence, and the tests never truncate that table. */
export const THREE_PUZZLE = 1

/**
 * The 3×3×3 as migration 012 leaves it, put back: a test that truncates `revisions` (or `pages`) takes the
 * puzzle's record with it, and every page below a set needs the puzzle's name for its URL. Safe to call when it's there.
 */
export async function seedSetsPuzzle (sql: postgres.Sql<{ bigint: number }>): Promise<void> {
  await sql`insert into pages (id, kind) values (${SET_PUZZLE_ID}, 'puzzle') on conflict (id) do nothing`
  await sql`insert into puzzles (page_id) values (${SET_PUZZLE_ID}) on conflict (page_id) do nothing`
  await sql`
    insert into revisions (puzzle_id, name, aliases, body, summary, kind)
    select p.id, '3×3×3', '{}', '', '', 'create' from puzzles p
    where p.page_id = ${SET_PUZZLE_ID} and not exists (select 1 from revisions r where r.puzzle_id = p.id)`
}
