-- Site-wide search (issue #33). Search runs over a table of documents, one per
-- alg, case or method page, each holding the folded words of the page's current
-- text. A trigger on revisions rewrites a page's document whenever it gets a
-- revision, so every write path (edits, restores, bulk revert) keeps it current.
-- Sets are few, and some have no record at all, so search reads them directly.
--
-- Words aren't stemmed and nothing is a stop word: a term is any run of letters,
-- digits and apostrophes, lowercased and without accents, so move letters such
-- as R, U and F2 (and R′, which is r') are terms like any other.
create extension if not exists unaccent;

-- Case, accents and compatibility forms folded away, and spaces and underscores
-- alike. What a name is compared by.
create function search_fold (t text) returns text language sql stable parallel safe as $$
  select left(btrim(regexp_replace(lower(unaccent(normalize(replace(coalesce(t, ''), '_', ' '), NFKC))), '\s+', ' ', 'g')), 200)
$$;

-- The words of a text, folded. Primes of every kind become an apostrophe, and a
-- word that ends in one is also listed without it, so a quoted word is still
-- found by itself while R′ stays different from R. A word is cut to its first
-- 100 characters, since a longer one can't go in the index (an entry is at most
-- about 2.7 kB) and a page's text may hold any length of unbroken characters;
-- queries are cut the same way, so a cut word still finds itself.
create function search_terms (t text) returns text[] language sql stable parallel safe as $$
  with words as (
    select left(regexp_replace(regexp_replace(raw, '^''+', ''), '''+$', ''''), 100) as w
    from regexp_split_to_table(
      regexp_replace(lower(unaccent(normalize(coalesce(t, ''), NFKC))), '[′’‘´]', '''', 'g'),
      '[\s!-&(-/:-@\[-`{-~…–—“”·×]+'
    ) as raw
  ), every as (
    select w from words
    union
    select rtrim(w, '''') from words where w like '%'''
  )
  select coalesce(array_agg(w order by w), '{}') from every where w <> ''
$$;

create table search_docs (
  kind       text not null check (kind in ('alg', 'case', 'method')),
  -- The id of the page's row: algs.id, case_pages.id or methods.id.
  page_id    bigint not null,
  -- The page's names, folded, for finding a page by exactly its name or alias.
  names      text[] not null default '{}',
  -- The terms of the names alone, to rank a name hit above a description hit.
  name_terms text[] not null default '{}',
  -- Every term of the page, from its names, text and (for algs) its moves.
  terms      text[] not null default '{}',
  -- Algs only: the full sequence, closing rotation included, as it is kept.
  sequence   text,
  -- The revision this row was built from. A revision that arrives late (a writer
  -- that waited on a lock while another committed) must not overwrite a newer one.
  revision_id bigint not null,
  primary key (kind, page_id)
);

create index search_docs_terms_idx on search_docs using gin (terms);
create index search_docs_names_idx on search_docs using gin (names);

-- Rewrite the document of the page a revision belongs to. Sets have no document.
-- Unless `p_force`, an older revision than the one indexed is ignored.
create function search_index_revision (r revisions, p_force boolean default false) returns void language plpgsql as $$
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
    select search_terms(array_to_string(all_names, E'\n') || E'\n' || r.body || E'\n' || set_id || ' ' || case_id)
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

-- Rebuild a page's document from its latest revision now, or remove it when no
-- revision is left. For when revisions are deleted or changed.
create function search_reindex_page (p_alg bigint, p_case bigint, p_method bigint) returns void language plpgsql as $$
declare
  r revisions;
begin
  select * into r from revisions
    where (p_alg is not null and alg_id = p_alg) or (p_case is not null and case_page_id = p_case)
       or (p_method is not null and method_id = p_method)
    order by id desc limit 1;
  if found then
    perform search_index_revision(r, true);
  else
    delete from search_docs
      where (kind = 'alg' and page_id = p_alg) or (kind = 'case' and page_id = p_case) or (kind = 'method' and page_id = p_method);
  end if;
end
$$;

create function revisions_search_trigger () returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    perform search_index_revision(new);
  elsif tg_op = 'UPDATE' then
    perform search_reindex_page(new.alg_id, new.case_page_id, new.method_id);
    if (old.alg_id, old.case_page_id, old.method_id) is distinct from (new.alg_id, new.case_page_id, new.method_id) then
      perform search_reindex_page(old.alg_id, old.case_page_id, old.method_id);
    end if;
  else
    perform search_reindex_page(old.alg_id, old.case_page_id, old.method_id);
  end if;
  return null;
end
$$;

create trigger revisions_search_insert after insert on revisions
  for each row execute function revisions_search_trigger();
create trigger revisions_search_update after update of body, name, aliases, alg_id, case_page_id, method_id on revisions
  for each row execute function revisions_search_trigger();
create trigger revisions_search_delete after delete on revisions
  for each row execute function revisions_search_trigger();

-- A page's row going away takes its document with it.
create function search_docs_page_deleted () returns trigger language plpgsql as $$
begin
  delete from search_docs where kind = tg_argv[0] and page_id = old.id;
  return null;
end
$$;

create trigger algs_search_delete after delete on algs for each row execute function search_docs_page_deleted('alg');
create trigger case_pages_search_delete after delete on case_pages for each row execute function search_docs_page_deleted('case');
create trigger methods_search_delete after delete on methods for each row execute function search_docs_page_deleted('method');

-- Index what's already there: the latest revision of every page.
select search_index_revision(r)
from revisions r
join (
  select max(id) as id from revisions where set_page_id is null group by alg_id, case_page_id, method_id
) latest on latest.id = r.id;
