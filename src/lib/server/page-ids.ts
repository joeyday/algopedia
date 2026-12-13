// Assigning page ids and finding the page an id belongs to (see "Page ids" in
// docs/design-spec.md). Every id is a row of the `pages` table, which is what
// makes the id space one for the whole site: its primary key is the unique
// constraint that catches a clash, and a page that goes away leaves its row. Every
// function takes the SQL client, so admin scripts and migrations can reuse them
// outside Astro.
import type postgres from 'postgres'
import { ALG_SETS } from '../analyzer/sets'
import { idLookalike, randomPageId, type PageKind } from '../page-ids'
import { readTimes } from '../puzzle-names'

type Sql = postgres.Sql | postgres.TransactionSql | postgres.ReservedSql

/** How many ids to try before giving up. A clash is about a one-in-trillions chance, so reaching this means the generator is broken. */
const MAX_TRIES = 100

/**
 * Whether a name or alias that any set, case or method has now is this id, as
 * names are compared, or is one of `avoid`. The built-in sets' names come from
 * the code, the sets' records from their latest revisions and the other pages'
 * names from the search index, which holds every current name folded.
 */
async function idIsAName (sql: Sql, id: string, avoid: ReadonlySet<string>): Promise<boolean> {
  if (avoid.has(id) || ALG_SETS.some((s) => idLookalike(s.name) === id)) return true
  const [doc] = await sql`select 1 from search_docs where kind in ('case', 'method', 'puzzle') and names && array[search_fold(${id}::text), search_fold(${readTimes(id)}::text)] limit 1`
  if (doc !== undefined) return true
  const [set] = await sql`
    select 1 from set_pages s
      join lateral (select name, aliases from revisions where set_page_id = s.id order by id desc limit 1) r on true,
      unnest(array[r.name] || r.aliases) as n
    where n is not null and search_fold(n) in (search_fold(${id}::text), search_fold(${readTimes(id)}::text)) limit 1`
  return set !== undefined
}

/**
 * Assign a page a new id: a random one that no page has and no set, case or
 * method is named, recorded in `pages`. The insert is what checks the first, so
 * two writers can't both take an id; on a clash, or when the id is somebody's
 * name (so that no name is ever a page's id, whichever came first), it picks

 * another. `avoid` are ids the page's own names would be (`idLookalike`), for a
 * page whose first revision isn't written yet, so its names can't be seen by
 * the check. `generate` is only replaced in tests.
 */
export async function assignPageId (sql: Sql, kind: PageKind, generate: () => string = randomPageId, avoid: Iterable<string> = []): Promise<string> {
  const avoided = new Set(avoid)
  for (let i = 0; i < MAX_TRIES; i++) {
    const id = generate()
    if (await idIsAName(sql, id, avoided)) continue
    const [row] = await sql<Array<{ id: string }>>`insert into pages (id, kind) values (${id}, ${kind}) on conflict (id) do nothing returning id`
    if (row !== undefined) return id
  }
  throw new Error(`Couldn't find a free page id in ${MAX_TRIES} tries.`)
}

/**
 * Record an id that was assigned before the page's row could be (a set's, which
 * is written in code, or a case's, which the engine derives), if it isn't already.
 * Throws if the id belongs to a page of another kind.
 */
export async function registerPageIds (sql: Sql, kind: PageKind, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await sql`insert into pages (id, kind) select i, ${kind} from unnest(${ids as string[]}::text[]) as i on conflict (id) do nothing`
  const other = await sql<Array<{ id: string, kind: string }>>`select id, kind from pages where id = any(${ids as string[]}::text[]) and kind <> ${kind}`
  if (other.length > 0) throw new Error(`These ids belong to other kinds of page: ${other.map((r) => `${r.id} (${r.kind})`).join(', ')}.`)
}

/** The kind of page each of these ids belongs to, for those that belong to one: the table's, and the sets the code defines, which are pages whether or not anything has recorded them yet. */
export async function pageKinds (sql: Sql, ids: readonly string[]): Promise<Map<string, PageKind>> {
  if (ids.length === 0) return new Map()
  const rows = await sql<Array<{ id: string, kind: PageKind }>>`select id, kind from pages where id = any(${ids as string[]}::text[])`
  const kinds = new Map(rows.map((r): [string, PageKind] => [r.id, r.kind]))
  for (const id of ids) if (!kinds.has(id)) { const built = builtInKind(id); if (built !== undefined) kinds.set(id, built) }
  return kinds
}

/** What a page id leads to, in the terms of the id URLs. */
export type FoundPage =
  | { kind: 'alg' | 'set' | 'puzzle', id: string }
  | { kind: 'method', id: string, puzzleId: string }
  | { kind: 'case', id: string, setId: string }

/** What the code itself says an id is: a built-in set's. (Cases are rows, made when they first exist.) */
const builtInKind = (id: string): PageKind | undefined => ALG_SETS.some((s) => s.id === id) ? 'set' : undefined

/** The page an id belongs to, or undefined if it belongs to none. A case's page is under its set, and a method's under its puzzle. */
export async function findPageById (sql: Sql, id: string): Promise<FoundPage | undefined> {
  const [row] = await sql<Array<{ id: string, kind: PageKind }>>`select id, kind from pages where id = ${id}`
  const kind = row?.kind ?? builtInKind(id)
  if (kind === undefined) return undefined
  if (kind === 'method') {
    const [method] = await sql<Array<{ puzzle_id: string }>>`
      select p.page_id as puzzle_id from methods m
        join lateral (select method_puzzle_id from revisions where method_id = m.id order by id desc limit 1) r on true
        join puzzles p on p.id = r.method_puzzle_id
      where m.page_id = ${id}`
    return method !== undefined ? { kind: 'method', id, puzzleId: method.puzzle_id } : undefined
  }
  if (kind !== 'case') return { kind, id }
  const [kase] = await sql<Array<{ set_id: string }>>`select set_id from case_pages where case_id = ${id}`
  return kase !== undefined ? { kind: 'case', id, setId: kase.set_id } : undefined
}

/**
 * The first of these names (or aliases) that is the id of a page, with that id.
 * No name can be one: an id URL must never be read as a name. Compared the way
 * names are, so "ABCD1234" is "abcd1234". There is no exception: a page's own
 * id can't be its name either.
 */
export async function nameTakenAsId (sql: Sql, names: readonly string[]): Promise<{ name: string, id: string } | undefined> {
  const looks = names.flatMap((name) => {
    const id = idLookalike(name)
    return id !== undefined ? [{ name, id }] : []
  })
  if (looks.length === 0) return undefined
  const taken = await pageKinds(sql, looks.map((l) => l.id))
  return looks.find((l) => taken.has(l.id))
}
