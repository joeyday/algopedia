-- Puzzles (issue #83): wiki pages at /puzzle, each with the methods and alg sets
-- that belong to it. A puzzle is a page like a method: anyone creates one, and its
-- record is a name, aliases and community text, revised as a whole. Every method
-- belongs to one puzzle, and that puzzle is part of the method's revision. Sets are
-- still defined in code and all belong to the 3×3×3, which this migration creates.
-- There is no puzzle logic yet (see #21): every puzzle is treated as a 3×3×3.
alter table pages drop constraint pages_kind_check;
alter table pages add constraint pages_kind_check check (kind in ('alg', 'set', 'case', 'method', 'puzzle'));

create table puzzles (
  id         bigint generated always as identity primary key,
  page_id    text not null unique references pages (id),
  created_at timestamptz not null default now()
);

-- A puzzle's revisions are in the revisions table with everyone's, so the abuse
-- controls see every edit. `puzzle_id` says a revision belongs to a puzzle's page;
-- `method_puzzle_id` is the puzzle a method revision puts its method on.
alter table revisions
  add column puzzle_id bigint references puzzles (id),
  add column method_puzzle_id bigint references puzzles (id),
  drop constraint revisions_one_page,
  drop constraint revisions_names_by_page;

create index revisions_puzzle_id_idx on revisions (puzzle_id, id desc) where puzzle_id is not null;

-- The 3×3×3, which the built-in sets (and so every method that uses one) belong to.
-- Its id is SET_PUZZLE_ID in src/lib/analyzer/sets.ts, and never changes.
insert into pages (id, kind) values ('r7qfeobx', 'puzzle');
insert into puzzles (page_id) values ('r7qfeobx');
insert into revisions (puzzle_id, name, aliases, body, summary, kind)
  select id, '3×3×3', '{}', '', '', 'create' from puzzles where page_id = 'r7qfeobx';

-- Every method that exists is on it.
update revisions set method_puzzle_id = (select id from puzzles where page_id = 'r7qfeobx') where method_id is not null;

alter table revisions
  add constraint revisions_one_page check (num_nonnulls(alg_id, case_page_id, set_page_id, method_id, puzzle_id) = 1),
  add constraint revisions_names_by_page check (
    case
      when alg_id is not null then name is null and aliases is null and set_ids is null and method_puzzle_id is null
      when case_page_id is not null then aliases is not null and set_ids is null and method_puzzle_id is null
      when set_page_id is not null then aliases is not null and set_ids is null and method_puzzle_id is null
      when puzzle_id is not null then name is not null and aliases is not null and set_ids is null and method_puzzle_id is null
      else name is not null and aliases is not null and set_ids is not null and method_puzzle_id is not null
    end
  );

-- Search finds puzzles too, and the name check for page ids reads their names from
-- the same documents.
alter table search_docs drop constraint search_docs_kind_check;
alter table search_docs add constraint search_docs_kind_check check (kind in ('alg', 'case', 'method', 'puzzle'));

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
  elsif r.method_id is not null or r.puzzle_id is not null then
    all_names := array[r.name] || r.aliases;
    insert into search_docs (kind, page_id, names, name_terms, terms, revision_id)
    values (case when r.method_id is not null then 'method' else 'puzzle' end, coalesce(r.method_id, r.puzzle_id),
            array(select search_fold(n) from unnest(all_names) n),
            search_terms(array_to_string(all_names, E'\n')),
            search_terms(array_to_string(all_names, E'\n') || E'\n' || r.body), r.id)
    on conflict (kind, page_id) do update
      set names = excluded.names, name_terms = excluded.name_terms, terms = excluded.terms, revision_id = excluded.revision_id
      where p_force or search_docs.revision_id < excluded.revision_id;
  end if;
end
$$;

drop trigger revisions_search_insert on revisions;
drop trigger revisions_search_update on revisions;
drop trigger revisions_search_delete on revisions;
drop function revisions_search_trigger ();
drop function search_reindex_page (bigint, bigint, bigint);

create function search_reindex_page (p_alg bigint, p_case bigint, p_method bigint, p_puzzle bigint) returns void language plpgsql as $$
declare
  r revisions;
begin
  select * into r from revisions
    where (p_alg is not null and alg_id = p_alg) or (p_case is not null and case_page_id = p_case)
       or (p_method is not null and method_id = p_method) or (p_puzzle is not null and puzzle_id = p_puzzle)
    order by id desc limit 1;
  if found then
    perform search_index_revision(r, true);
  else
    delete from search_docs
      where (kind = 'alg' and page_id = p_alg) or (kind = 'case' and page_id = p_case)
         or (kind = 'method' and page_id = p_method) or (kind = 'puzzle' and page_id = p_puzzle);
  end if;
end
$$;

create function revisions_search_trigger () returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    perform search_index_revision(new);
  elsif tg_op = 'UPDATE' then
    perform search_reindex_page(new.alg_id, new.case_page_id, new.method_id, new.puzzle_id);
    if (old.alg_id, old.case_page_id, old.method_id, old.puzzle_id) is distinct from (new.alg_id, new.case_page_id, new.method_id, new.puzzle_id) then
      perform search_reindex_page(old.alg_id, old.case_page_id, old.method_id, old.puzzle_id);
    end if;
  else
    perform search_reindex_page(old.alg_id, old.case_page_id, old.method_id, old.puzzle_id);
  end if;
  return null;
end
$$;

create trigger revisions_search_insert after insert on revisions
  for each row execute function revisions_search_trigger();
create trigger revisions_search_update after update of body, name, aliases, alg_id, case_page_id, method_id, puzzle_id on revisions
  for each row execute function revisions_search_trigger();
create trigger revisions_search_delete after delete on revisions
  for each row execute function revisions_search_trigger();

create trigger puzzles_search_delete after delete on puzzles for each row execute function search_docs_page_deleted('puzzle');

-- The 3×3×3's revision went in before the new function and triggers were, so its document is made now.
select search_index_revision(r) from revisions r where r.puzzle_id is not null;
