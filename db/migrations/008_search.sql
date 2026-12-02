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
  select btrim(regexp_replace(lower(unaccent(normalize(replace(coalesce(t, ''), '_', ' '), NFKC))), '\s+', ' ', 'g'))
$$;

-- The words of a text, folded. Primes of every kind become an apostrophe, and a
-- word that ends in one is also listed without it, so a quoted word is still
-- found by itself while R′ stays different from R.
create function search_terms (t text) returns text[] language sql stable parallel safe as $$
  with words as (
    select regexp_replace(regexp_replace(raw, '^''+', ''), '''+$', '''') as w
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
  primary key (kind, page_id)
);

create index search_docs_terms_idx on search_docs using gin (terms);
create index search_docs_names_idx on search_docs using gin (names);

-- Rewrite the document of the page a revision belongs to. Sets have no document.
create function search_index_revision (r revisions) returns void language plpgsql as $$
declare
  all_names text[];
  seq text;
  doc_terms text[];
begin
  if r.alg_id is not null then
    select regexp_replace(canonical, '[\[\]]', '', 'g') into seq from algs where id = r.alg_id;
    insert into search_docs (kind, page_id, terms, sequence)
    values ('alg', r.alg_id, search_terms(r.body || ' ' || seq), seq)
    on conflict (kind, page_id) do update set terms = excluded.terms, sequence = excluded.sequence;
  elsif r.case_page_id is not null then
    all_names := array_remove(array[r.name] || r.aliases, null);
    select search_terms(array_to_string(all_names, E'\n') || E'\n' || r.body || E'\n' || set_id || ' ' || case_id)
      into doc_terms from case_pages where id = r.case_page_id;
    insert into search_docs (kind, page_id, names, name_terms, terms)
    values ('case', r.case_page_id, array(select search_fold(n) from unnest(all_names) n),
            search_terms(array_to_string(all_names, E'\n')), doc_terms)
    on conflict (kind, page_id) do update
      set names = excluded.names, name_terms = excluded.name_terms, terms = excluded.terms;
  elsif r.method_id is not null then
    all_names := array[r.name] || r.aliases;
    insert into search_docs (kind, page_id, names, name_terms, terms)
    values ('method', r.method_id, array(select search_fold(n) from unnest(all_names) n),
            search_terms(array_to_string(all_names, E'\n')),
            search_terms(array_to_string(all_names, E'\n') || E'\n' || r.body))
    on conflict (kind, page_id) do update
      set names = excluded.names, name_terms = excluded.name_terms, terms = excluded.terms;
  end if;
end
$$;

create function revisions_search_trigger () returns trigger language plpgsql as $$
begin
  perform search_index_revision(new);
  return new;
end
$$;

create trigger revisions_search after insert on revisions
  for each row execute function revisions_search_trigger();

-- Index what's already there: the latest revision of every page.
select search_index_revision(r)
from revisions r
join (
  select max(id) as id from revisions where set_page_id is null group by alg_id, case_page_id, method_id
) latest on latest.id = r.id;
