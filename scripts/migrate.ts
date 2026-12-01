// Applies db/migrations/*.sql in order, once each.
// Run: npm run db:migrate
import { readdirSync, readFileSync } from 'node:fs'
import postgres from 'postgres'

const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL
if (url === undefined || url === '') throw new Error('Set DATABASE_URL_DIRECT or DATABASE_URL.')
const sql = postgres(url, { onnotice: () => {} })
const dir = new URL('../db/migrations/', import.meta.url)

await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`
const applied = new Set((await sql<Array<{ name: string }>>`select name from schema_migrations`).map((r) => r.name))
for (const name of readdirSync(dir).filter((f: string) => f.endsWith('.sql')).sort()) {
  if (applied.has(name)) continue
  await sql.begin(async (tx) => {
    await tx.unsafe(readFileSync(new URL(name, dir), 'utf8'))
    await tx`insert into schema_migrations (name) values (${name})`
  })
  console.log(`applied ${name}`)
}
await sql.end()
