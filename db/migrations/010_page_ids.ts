// The step that gives every page its id (see 010_page_ids.sql), in the same
// transaction as the SQL: moves every stored reference to a set from the set's
// old id (its name) to its new one, records the built-in sets, the cases and
// every id already in use in `pages`, and then gives each alg and method an
// id. Case ids are kept as they are. It throws, so the migration rolls back, if
// a name or alias a page has now is the id of a page, or if two pages would
// share an id; fix those by hand and migrate again.
import type postgres from 'postgres'
import { SET_ID } from '../../src/lib/analyzer/sets'
import { idLookalike } from '../../src/lib/page-ids'
import { assignPageId, registerBuiltInPages, registerPageIds } from '../../src/lib/server/page-ids'

export default async function after (tx: postgres.TransactionSql): Promise<void> {
  const olds = Object.keys(SET_ID)
  const news = Object.values(SET_ID)

  // Stored references to sets: new ids everywhere an old one is held, history included.
  for (const [old, id] of Object.entries(SET_ID)) {
    await tx`update set_pages set set_id = ${id} where set_id = ${old}`
    await tx`update case_pages set set_id = ${id} where set_id = ${old}`
    await tx`update case_addresses set set_id = ${id} where set_id = ${old}`
  }
  const methodRevisions = await tx<Array<{ id: number, set_ids: string[] }>>`select id, set_ids from revisions where set_ids is not null`
  const moved = new Map(Object.entries(SET_ID))
  for (const r of methodRevisions) {
    const ids = r.set_ids.map((x) => moved.get(x) ?? x)
    if (ids.some((x, i) => x !== r.set_ids[i])) await tx`update revisions set set_ids = ${ids}::text[] where id = ${r.id}`
  }
  // Alg analyses name the sets an alg is in. The analyzer version is left as it was: the stored analyses are now
  // what that version computes (only the ids differ from before), and a row that is still on an older one is
  // brought up to date by reanalysis, whichever way it's run.
  await tx`
    update algs set analysis = jsonb_set(analysis, '{sets}', (
      select coalesce(jsonb_agg(case when m.id is not null then jsonb_set(t.s, '{id}', to_jsonb(m.id)) else t.s end order by t.n), '[]'::jsonb)
      from jsonb_array_elements(analysis->'sets') with ordinality as t (s, n)
      left join unnest(${olds}::text[], ${news}::text[]) as m (old, id) on m.old = t.s->>'id'))
    where exists (select 1 from jsonb_array_elements(analysis->'sets') s where s->>'id' = any(${olds}::text[]))`

  // Every id that already exists is a page: the built-in sets, the cases the engine lists, and any other case
  // that has a page or an alg that solves it (an unlisted set's).
  await registerBuiltInPages(tx)
  const known = await tx<Array<{ case_id: string }>>`
    select case_id from case_pages
    union select s->>'caseId' from algs, jsonb_array_elements(analysis->'sets') s`
  await registerPageIds(tx, 'case', known.map((r) => r.case_id))

  // No name or alias is an id. Only what each page is called now counts: older revisions are history, which
  // can't be changed (and which a restore is refused for, if it would bring such a name back).
  const names = await tx<Array<{ name: string }>>`
    select distinct n as name
    from revisions r, unnest(array[r.name] || coalesce(r.aliases, '{}')) n
    where r.id in (select max(id) from revisions group by alg_id, case_page_id, set_page_id, method_id) and n is not null`
  const lookalikes = names.flatMap((r) => idLookalike(r.name) !== undefined ? [r.name] : [])
  if (lookalikes.length > 0) {
    const ids = await tx<Array<{ id: string }>>`select id from pages where id = any(${lookalikes.map((n) => idLookalike(n) ?? '')}::text[])`
    const taken = new Set(ids.map((r) => r.id))
    const bad = lookalikes.filter((n) => taken.has(idLookalike(n) ?? ''))
    if (bad.length > 0) throw new Error(`These names or aliases are page ids; rename them, then migrate again: ${bad.join(', ')}`)
  }

  // Now the algs and methods, which get random ids that none of the above has.
  const algs = await tx<Array<{ id: number }>>`select id from algs where page_id is null order by id`
  for (const { id } of algs) await tx`update algs set page_id = ${await assignPageId(tx, 'alg')} where id = ${id}`
  const methods = await tx<Array<{ id: number }>>`select id from methods where page_id is null order by id`
  for (const { id } of methods) await tx`update methods set page_id = ${await assignPageId(tx, 'method')} where id = ${id}`

  // Case documents in search held the set's old id as a term; rebuild them.
  await tx`select search_reindex_page(null, id, null) from case_pages`
  console.log(`  gave ${algs.length} alg(s) and ${methods.length} method(s) their ids`)
}
