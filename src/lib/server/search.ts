// Site-wide search over names, aliases, descriptions and move sequences. Cases,
// methods and algs are searched in the search_docs table (migration 008), which
// a trigger on revisions keeps current; sets are few and some have no record,
// so they're matched directly with the same SQL functions. Every function takes
// the SQL client.
import type postgres from 'postgres'
import { ALG_SETS } from '../analyzer/sets'
import type { CubeState } from '../analyzer'
import { setDescriptions } from '../../copy'
import { parseQuery, type ParsedQuery } from '../search-query'

type Sql = postgres.Sql | postgres.TransactionSql

/** Most hits of each kind a results page shows. */
export const HITS_PER_KIND = 40

export interface SetHit { id: string, name: string | null, aliases: string[] }
export interface CaseHit { setId: string, caseId: string, name: string | null, aliases: string[] }
export interface MethodHit { id: number, name: string, aliases: string[] }
/** `name` is null until algs can be named (#31). */
export interface AlgHit { canonical: string, name: string | null, stm: number, diagram: string | null, netEffect: CubeState | null, setId: string | null }

export interface Hits<T> { hits: T[], total: number }
export interface SearchResults {
  query: ParsedQuery
  sets: Hits<SetHit>
  cases: Hits<CaseHit>
  methods: Hits<MethodHit>
  algs: Hits<AlgHit>
}

/** A page a query is exactly the name or alias of. */
export type ExactMatch = { kind: 'set', id: string } | { kind: 'case', setId: string, caseId: string } | { kind: 'method', name: string }

const none = <T>(): Hits<T> => ({ hits: [], total: 0 })

/** What search knows of each set: every name it goes by and all its text. */
async function setDocs (sql: Sql): Promise<Array<{ id: string, name: string | null, aliases: string[], names: string[], text: string }>> {
  const rows = await sql<Array<{ set_id: string, name: string | null, aliases: string[], body: string }>>`
    select distinct on (s.id) s.set_id, r.name, r.aliases, r.body
    from set_pages s join revisions r on r.set_page_id = s.id
    order by s.id, r.id desc`
  const records = new Map(rows.map((r) => [r.set_id, r]))
  return ALG_SETS.map((s) => {
    const r = records.get(s.id)
    const names = [...new Set([s.id, s.name, ...(r?.name != null ? [r.name] : []), ...(r?.aliases ?? [])])]
    return { id: s.id, name: r?.name ?? null, aliases: r?.aliases ?? [], names, text: [...names, r?.body ?? '', setDescriptions[s.id] ?? ''].join('\n') }
  })
}

/**
 * The pages whose name or alias is exactly `text`, ignoring case, accents and
 * spaces versus underscores; stops after two, since one is all that matters.
 */
export async function exactMatches (sql: Sql, text: string): Promise<ExactMatch[]> {
  const [docs, sets] = await Promise.all([
    sql<Array<{ kind: 'case' | 'method', set_id: string | null, case_id: string | null, name: string | null }>>`
      select d.kind, c.set_id, c.case_id, m.name
      from search_docs d
        left join case_pages c on d.kind = 'case' and c.id = d.page_id
        left join lateral (select r.name from revisions r where d.kind = 'method' and r.method_id = d.page_id order by r.id desc limit 1) m on true
      where d.kind in ('case', 'method') and d.names @> array[search_fold(${text}::text)]
      limit 2`,
    setDocs(sql)
  ])
  const folded = await sql<Array<{ id: string }>>`
    select s.id from unnest(${sets.map((s) => s.id)}::text[], ${sets.map((s) => s.names.join('\n'))}::text[]) as s (id, names)
    where search_fold(${text}::text) = any (select search_fold(n) from unnest(string_to_array(s.names, E'\n')) n)`
  return [
    ...folded.map((s): ExactMatch => ({ kind: 'set', id: s.id })),
    ...docs.map((d): ExactMatch => d.kind === 'case'
      ? { kind: 'case', setId: d.set_id ?? '', caseId: d.case_id ?? '' }
      : { kind: 'method', name: d.name ?? '' })
  ].slice(0, 2)
}

/** The page a query leads straight to, if it's exactly one page's name or alias. Quoted queries never do. */
export async function directTarget (sql: Sql, query: ParsedQuery): Promise<ExactMatch | undefined> {
  if (query.text === '' || query.text.includes('"') || query.text.includes('“')) return undefined
  const found = await exactMatches(sql, query.text)
  return found.length === 1 ? found[0] : undefined
}

/**
 * Every page matching a query: all its keywords (as whole words, in any field)
 * and, if it has quoted sequences, only algs containing each one. Name hits
 * come before text hits.
 */
export async function search (sql: Sql, text: string): Promise<SearchResults> {
  const query = parseQuery(text)
  const empty: SearchResults = { query, sets: none(), cases: none(), methods: none(), algs: none() }
  if (query.keywords.length === 0 && query.sequences.length === 0) return empty
  const words = query.keywords.join(' ')
  const needles = `${words} ${query.sequences.join(' ')}`
  const [sets, cases, methods, algs] = await Promise.all([
    query.sequences.length > 0 || words === '' ? none<SetHit>() : findSets(sql, words),
    query.sequences.length > 0 ? none<CaseHit>() : findCases(sql, words),
    query.sequences.length > 0 ? none<MethodHit>() : findMethods(sql, words),
    findAlgs(sql, needles, query.sequences)
  ])
  return { query, sets, cases, methods, algs }
}

async function findSets (sql: Sql, words: string): Promise<Hits<SetHit>> {
  const docs = await setDocs(sql)
  const rows = await sql<Array<{ id: string, in_name: boolean }>>`
    select s.id, search_terms(s.names) @> search_terms(${words}::text) as in_name
    from unnest(${docs.map((s) => s.id)}::text[], ${docs.map((s) => s.names.join('\n'))}::text[], ${docs.map((s) => s.text)}::text[]) as s (id, names, text)
    where search_terms(s.text) @> search_terms(${words}::text)`
  const byId = new Map(docs.map((d) => [d.id, d]))
  const hits = rows
    .sort((a, b) => {
      const order = (id: string): number => ALG_SETS.findIndex((s) => s.id === id)
      return a.in_name !== b.in_name ? (a.in_name ? -1 : 1) : order(a.id) - order(b.id)
    })
    .flatMap((r) => byId.get(r.id) ?? [])
    .map((d): SetHit => ({ id: d.id, name: d.name, aliases: d.aliases }))
  return { hits, total: hits.length }
}

async function findCases (sql: Sql, words: string): Promise<Hits<CaseHit>> {
  const rows = await sql<Array<{ set_id: string, case_id: string, name: string | null, aliases: string[], total: number }>>`
    with q as (select search_terms(${words}::text) as t)
    select c.set_id, c.case_id, r.name, r.aliases, count(*) over ()::int as total
    from search_docs d cross join q
      join case_pages c on c.id = d.page_id
      join lateral (select name, aliases from revisions where case_page_id = c.id order by id desc limit 1) r on true
    where d.kind = 'case' and d.terms @> q.t
    order by d.name_terms @> q.t desc, r.name is null, c.set_id, length(c.case_id), c.case_id
    limit ${HITS_PER_KIND}`
  return { hits: rows.map((r) => ({ setId: r.set_id, caseId: r.case_id, name: r.name, aliases: r.aliases })), total: rows[0]?.total ?? 0 }
}

async function findMethods (sql: Sql, words: string): Promise<Hits<MethodHit>> {
  const rows = await sql<Array<{ id: number, name: string, aliases: string[], total: number }>>`
    with q as (select search_terms(${words}::text) as t)
    select d.page_id as id, r.name, r.aliases, count(*) over ()::int as total
    from search_docs d cross join q
      join lateral (select name, aliases from revisions where method_id = d.page_id order by id desc limit 1) r on true
    where d.kind = 'method' and d.terms @> q.t
    order by d.name_terms @> q.t desc, r.name
    limit ${HITS_PER_KIND}`
  return { hits: rows.map((r) => ({ id: r.id, name: r.name, aliases: r.aliases })), total: rows[0]?.total ?? 0 }
}

/** Algs have every term of `needles` in their sequence or description, and each of `sequences` as an exact run of their moves, case included. */
async function findAlgs (sql: Sql, needles: string, sequences: string[]): Promise<Hits<AlgHit>> {
  const rows = await sql<Array<{ canonical: string, stm: number, diagram: string | null, net_effect: CubeState | null, set_id: string | null, total: number }>>`
    with q as (select search_terms(${needles}::text) as t)
    select a.canonical, (a.analysis->>'stm')::int as stm,
           a.analysis->'sets'->0->>'diagram' as diagram, a.analysis->'sets'->0->>'id' as set_id,
           case when jsonb_array_length(a.analysis->'sets') = 0 then a.analysis->'netEffect' end as net_effect,
           count(*) over ()::int as total
    from search_docs d cross join q
      join algs a on a.id = d.page_id
    where d.kind = 'alg' and d.terms @> q.t
      and coalesce((select bool_and(position(' ' || s || ' ' in ' ' || d.sequence || ' ') > 0) from unnest(${sequences}::text[]) s), true)
    order by (a.analysis->>'stm')::int, a.canonical
    limit ${HITS_PER_KIND}`
  return {
    hits: rows.map((r) => ({ canonical: r.canonical, name: null, stm: r.stm, diagram: r.diagram, netEffect: r.net_effect, setId: r.set_id })),
    total: rows[0]?.total ?? 0
  }
}
