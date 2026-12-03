// A throwaway Postgres schema for a test suite: the migrations applied afresh,
// then the schema dropped. Every connection of the suite has its search_path
// pinned to that schema, so even after a reconnect nothing reaches real tables.
// Schemas left by a crashed run are dropped, once they're an hour old, by the next.
import { readdirSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import type postgres from 'postgres'
import { connect } from '../src/lib/server/pg'

export interface TestDb {
  schema: string
  sql: postgres.Sql<{ bigint: number }>
  admin: postgres.Sql<{ bigint: number }>
  drop: () => Promise<void>
}

export async function createTestDb (url: string, suite: string): Promise<TestDb> {
  const stamp = Date.now()
  const schema = `test_${suite}_${stamp}_${randomBytes(3).toString('hex')}`
  const admin = connect(url, { max: 1 })
  // An extension is installed once per database, whatever the schema, so it has
  // to live where every suite can see it, not in whichever suite migrates first.
  await admin.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended('test-extensions', 0))`
    await tx`create extension if not exists unaccent with schema public`
    const [at] = await tx<Array<{ s: string }>>`select n.nspname as s from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'unaccent'`
    if (at?.s.startsWith('test_') === true) await tx`alter extension unaccent set schema public`
  })
  // Leftovers of crashed runs: only this suite's schemas, and only old ones.
  const old = await admin<Array<{ schema_name: string }>>`select schema_name from information_schema.schemata where schema_name like ${`test\\_${suite}\\_%`}`
  for (const { schema_name: name } of old) {
    if (Number(name.split('_')[2]) < stamp - 3_600_000) await admin.unsafe(`drop schema "${name}" cascade`)
  }
  await admin.unsafe(`create schema ${schema}`)
  const sql = connect(url, { max: 1, searchPath: `${schema},public` })
  const dir = new URL('../db/migrations/', import.meta.url)
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) await sql.unsafe(readFileSync(new URL(f, dir), 'utf8'))
  const drop = async (): Promise<void> => {
    await sql.end()
    await admin.unsafe(`drop schema if exists ${schema} cascade`)
    await admin.end()
  }
  return { schema, sql, admin, drop }
}
