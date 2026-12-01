-- Case pages: community names and text for the engine's cases (issue #1).
-- A case exists because the engine lists it; its record here is created by its
-- first edit. The case id comes from the engine (see "Layer 2" in
-- docs/design-spec.md), so it's stored as text and never checked against a list.
create table case_pages (
  id         bigint generated always as identity primary key,
  set_id     text not null,
  case_id    text not null,
  created_at timestamptz not null default now(),
  unique (set_id, case_id)
);

-- Case revisions live in the same table as alg revisions, so rate limits, IP
-- hash purging, recent changes and bulk revert see every edit. Each revision
-- belongs to exactly one page. A case revision is the whole record: its
-- canonical name (null for none), its aliases and its community text.
alter table revisions
  alter column alg_id drop not null,
  add column case_page_id bigint references case_pages (id),
  add column name text,
  add column aliases text[],
  add constraint revisions_one_page check ((alg_id is null) <> (case_page_id is null)),
  add constraint revisions_names_only_on_cases check (
    case when case_page_id is null then name is null and aliases is null else aliases is not null end
  );

create index revisions_case_page_id_idx on revisions (case_page_id, id desc) where case_page_id is not null;
