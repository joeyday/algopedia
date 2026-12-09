// Applies db/migrations/*.sql in order, once each. A migration may have a
// companion with the same name and a .ts extension, whose default export runs in
// the same transaction after the SQL, for steps SQL can't do (009 fills a table
// from history). If it throws, the migration is rolled back.
// Run: npm run db:migrate
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'

const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL
if (url === undefined || url === '') throw new Error('Set DATABASE_URL_DIRECT or DATABASE_URL.')
const sql = postgres(url, { onnotice: () => {} })
const dir = new URL('../db/migrations/', import.meta.url)

await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`
const applied = new Set((await sql<Array<{ name: string }>>`select name from schema_migrations`).map((r) => r.name))
try {
  for (const name of readdirSync(dir).filter((f: string) => f.endsWith('.sql')).sort()) {
    if (applied.has(name)) continue
    await sql.begin(async (tx) => {
      await tx.unsafe(readFileSync(new URL(name, dir), 'utf8'))
      const companion = new URL(name.replace(/\.sql$/, '.ts'), dir)
      if (existsSync(companion)) await ((await import(fileURLToPath(companion))) as { default: (tx: postgres.TransactionSql) => Promise<void> }).default(tx)
      await tx`insert into schema_migrations (name) values (${name})`
    })
    console.log(`applied ${name}`)
  }
} catch (e) {
  // A migration's own message (such as the clashes 009 lists) reads better without a stack.
  console.error(e instanceof Error ? e.message : e)
  process.exitCode = 1
}
await sql.end()
