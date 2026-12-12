// Stored case ids for the tests. On the site a case's id is assigned when the case
// first exists and kept in its `case_pages` row; the code that lists a set's cases
// reads them from a table loaded at startup. Tests that don't have a database stand
// in a fixed id for every case the engine lists (so they can name cases), and ones
// that do put the same ids into their rows. The ids are the ones the site had before
// they were stored, which is only so they look like real ones.
import type postgres from 'postgres'
import { enumerateCases } from '../src/lib/analyzer/cases'
import { ALG_SETS } from '../src/lib/analyzer/sets'
import { setCaseIds } from '../src/lib/server/case-ids'

/** Cyrb53 in base 36 of the set's name and the key: the rule cases had their ids worked out by before they were stored. Here only to make ids that look real, and to check a migration against. */
export function legacyCaseId (setName: string, key: string): string {
  const s = `${setName}:${key}`
  let h1 = 0xdeadbeef; let h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return n.toString(36).padStart(8, '0').slice(-8)
}

/** A stand-in id for every case of every set the engine lists. */
export function testCases (): Array<{ setId: string, key: string, id: string }> {
  return ALG_SETS.flatMap((s) => enumerateCases(s.id)?.cases.map((c) => ({ setId: s.id, key: c.key, id: legacyCaseId(s.name, c.key) })) ?? [])
}

/** Make the stand-in ids what the code that lists cases reads. Call once, at the top of a test file. */
export function useTestCaseIds (): void {
  setCaseIds(testCases())
}

/** Give a test database a page and a `case_pages` row for every listed case, with the stand-in ids, as the migration and startup do. */
export async function seedListedCases (sql: postgres.Sql): Promise<void> {
  const cases = testCases()
  for (let i = 0; i < cases.length; i += 500) {
    const chunk = cases.slice(i, i + 500)
    await sql`insert into pages (id, kind) select i, 'case' from unnest(${chunk.map((c) => c.id)}::text[]) as i on conflict (id) do nothing`
    await sql`
      insert into case_pages (set_id, case_key, case_id)
      select * from unnest(${chunk.map((c) => c.setId)}::text[], ${chunk.map((c) => c.key)}::text[], ${chunk.map((c) => c.id)}::text[])
      on conflict (set_id, case_key) do nothing`
  }
}
