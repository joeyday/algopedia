// The step that gives every page its id (see 010_page_ids.sql), in the same
// transaction as the SQL: moves every stored reference to a set from the set's
// old id (its name) to its new one, records the built-in sets, gives every case
// a `case_pages` row holding its key and the id it has (the last time one is
// worked out), and then gives each alg and method an id. It throws, so the migration rolls back, if
// a name or alias a page has now is the id of a page, or if two pages would
// share an id; fix those by hand and migrate again.
import type postgres from 'postgres'
import { ANALYZER_VERSION, analyze, type Analysis } from '../../src/lib/analyzer'
import { enumerateCases } from '../../src/lib/analyzer/cases'
import { ALG_SETS, SET_ID } from '../../src/lib/analyzer/sets'
import { idLookalike } from '../../src/lib/page-ids'
import { assignPageId, registerPageIds } from '../../src/lib/server/page-ids'

/**
 * The id a case had before ids were stored: cyrb53 in base 36 of its set's name
 * (what the set was called then) and its key. Only this migration knows it: it is
 * how the ids that exist are carried over, once, and nothing computes one again.
 */
function legacyCaseId (setName: string, key: string): string {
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

  // Every case is a page with a `case_pages` row, holding its key and the id it has now. Those ids were worked
  // out from the key until now, by the rule below; this is the one time they are, and from here on they are
  // stored and never worked out again.
  await registerPageIds(tx, 'set', ALG_SETS.map((s) => s.id))
  const cases = new Map<string, { setId: string, key: string, id: string }>()
  const add = (setId: string, key: string, id: string): void => {
    const was = cases.get(`${setId}\n${key}`)
    if (was !== undefined && was.id !== id) throw new Error(`The ${setId} case ${key} has two ids, ${was.id} and ${id}.`)
    cases.set(`${setId}\n${key}`, { setId, key, id })
  }
  // The cases the engine lists.
  for (const set of ALG_SETS) for (const c of enumerateCases(set.id)?.cases ?? []) add(set.id, c.key, legacyCaseId(set.name, c.key))
  // The cases of a set the engine doesn't list (F2L) are the ones algs solve. An alg's stored analysis has the id,
  // and analyzing the alg again gives the key.
  const algRows = await tx<Array<{ canonical: string, analysis: { sets: Array<{ id: string, caseId: string }> }, analyzer_version: number }>>`select canonical, analysis, analyzer_version from algs`
  const refresh: Array<{ canonical: string, analysis: Analysis }> = []
  for (const row of algRows) {
    const r = await analyze(row.canonical)
    if (!r.ok) throw new Error(`Stored alg no longer parses: ${row.canonical}: ${r.error}`)
    // A row from an older analyzer is brought fully up to date below, so that nothing is left for the release that
    // is still serving between this migration and the deploy to reanalyze (it would write the old set names back).
    if (row.analyzer_version < ANALYZER_VERSION) refresh.push({ canonical: row.canonical, analysis: r.analysis })
    for (const m of r.analysis.sets) {
      if (enumerateCases(m.id) !== null) continue
      // (An analysis made by an older analyzer may not have it yet: the rule gives the id it would have had, and reanalysis stores it.)
      const stored = row.analysis.sets.find((s) => s.id === m.id)?.caseId ?? legacyCaseId(ALG_SETS.find((x) => x.id === m.id)?.name ?? m.id, m.caseKey)
      add(m.id, m.caseKey, stored)
    }
  }
  // Rows from an older analyzer than the running one get the current analysis, with the new set ids and stored case ids.
  for (const { canonical, analysis } of refresh) {
    const sets = analysis.sets.map(({ caseKey, ...m }) => {
      const found = cases.get(`${m.id}\n${caseKey}`)
      if (found === undefined) throw new Error(`${canonical} is in the ${m.name} case ${caseKey}, which has no id.`)
      return { ...m, caseId: found.id }
    })
    await tx`update algs set analysis = ${tx.json({ ...analysis, sets })}, analyzer_version = ${ANALYZER_VERSION}, analyzed_at = now() where canonical = ${canonical}`
  }
  const all = [...cases.values()]
  await registerPageIds(tx, 'case', all.map((c) => c.id))
  // A page edited before keeps its id, and gains its key; every other case gets its row now.
  for (let i = 0; i < all.length; i += 500) {
    const chunk = all.slice(i, i + 500)
    await tx`
      insert into case_pages (set_id, case_key, case_id)
      select * from unnest(${chunk.map((c) => c.setId)}::text[], ${chunk.map((c) => c.key)}::text[], ${chunk.map((c) => c.id)}::text[])
      on conflict (set_id, case_id) do update set case_key = excluded.case_key`
  }
  const keyless = await tx<Array<{ set_id: string, case_id: string }>>`select set_id, case_id from case_pages where case_key is null`
  if (keyless.length > 0) throw new Error(`These case pages match no case the engine lists or an alg solves; fix or remove them, then migrate again: ${keyless.map((r) => `${r.set_id}/${r.case_id}`).join(', ')}`)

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
