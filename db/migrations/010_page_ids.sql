-- Page ids (issue #37): every alg, set, case and method gets an id that's
-- assigned when the page is created and never changes (see "Page ids" in
-- docs/design-spec.md). `pages` holds every id on the site, whatever kind of
-- page it belongs to, so its primary key is what makes the id space one and what
-- catches the rare clash when a random id is assigned. A page that is ever
-- deleted keeps its row, and so its id is never used again.
--
-- This migration makes the table and the columns; its companion 010_page_ids.ts
-- fills them (it needs the ids written in code), and 011 then makes them
-- required.
create table pages (
  id         text primary key check (id ~ '^[a-z0-9]{8}$'),
  kind       text not null check (kind in ('alg', 'set', 'case', 'method')),
  created_at timestamptz not null default now()
);

-- A case's key is what the analyzer computes to define it (the masked-state key,
-- unique within its set); the case's row, which every case has from the moment it
-- exists, holds it beside its page id. 010_page_ids.ts fills it.
alter table case_pages add column case_key text;

-- A set's page is stored by its id (set_pages.set_id and the set_id of case
-- pages, case addresses and analyses are all set ids, which until now were the
-- sets' names); a case's id is case_pages.case_id. The bigint ids stay for the
-- tables' own use, and these are what pages are known by.
alter table algs add column page_id text unique references pages (id);
alter table methods add column page_id text unique references pages (id);

-- A case's search document held its set's id as a term, so that "PLL" found its
-- cases. A set's id is now a random one that means nothing to a searcher, so the
-- case's own id is all it holds (search adds the set's names when it looks); the
-- companion step rewrites the documents.
create or replace function search_index_revision (r revisions, p_force boolean default false) returns void language plpgsql as $$
declare
  all_names text[];
  seq text;
  doc_terms text[];
begin
  if r.alg_id is not null then
    select regexp_replace(canonical, '[\[\]]', '', 'g') into seq from algs where id = r.alg_id;
    insert into search_docs (kind, page_id, terms, sequence, revision_id)
    values ('alg', r.alg_id, search_terms(r.body || ' ' || seq), seq, r.id)
    on conflict (kind, page_id) do update
      set terms = excluded.terms, sequence = excluded.sequence, revision_id = excluded.revision_id
      where p_force or search_docs.revision_id < excluded.revision_id;
  elsif r.case_page_id is not null then
    all_names := array_remove(array[r.name] || r.aliases, null);
    select search_terms(array_to_string(all_names, E'\n') || E'\n' || r.body || E'\n' || case_id)
      into doc_terms from case_pages where id = r.case_page_id;
    insert into search_docs (kind, page_id, names, name_terms, terms, revision_id)
    values ('case', r.case_page_id, array(select search_fold(n) from unnest(all_names) n),
            search_terms(array_to_string(all_names, E'\n')), doc_terms, r.id)
    on conflict (kind, page_id) do update
      set names = excluded.names, name_terms = excluded.name_terms, terms = excluded.terms, revision_id = excluded.revision_id
      where p_force or search_docs.revision_id < excluded.revision_id;
  elsif r.method_id is not null then
    all_names := array[r.name] || r.aliases;
    insert into search_docs (kind, page_id, names, name_terms, terms, revision_id)
    values ('method', r.method_id, array(select search_fold(n) from unnest(all_names) n),
            search_terms(array_to_string(all_names, E'\n')),
            search_terms(array_to_string(all_names, E'\n') || E'\n' || r.body), r.id)
    on conflict (kind, page_id) do update
      set names = excluded.names, name_terms = excluded.name_terms, terms = excluded.terms, revision_id = excluded.revision_id
      where p_force or search_docs.revision_id < excluded.revision_id;
  end if;
end
$$;
