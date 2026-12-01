-- Set pages: a community name and text for each alg set (issue #2). A set
-- exists because the engine defines it; its record here is created by its first
-- edit, like a case's.
create table set_pages (
  id         bigint generated always as identity primary key,
  set_id     text not null unique,
  created_at timestamptz not null default now()
);

-- Set revisions share the revisions table with alg and case revisions, so the
-- abuse controls see every edit. A set revision is the whole record: its name
-- (null for none) and its community text. Sets have no aliases yet (#36).
alter table revisions
  add column set_page_id bigint references set_pages (id),
  drop constraint revisions_one_page,
  drop constraint revisions_names_only_on_cases,
  add constraint revisions_one_page check (num_nonnulls(alg_id, case_page_id, set_page_id) = 1),
  add constraint revisions_names_by_page check (
    case
      when alg_id is not null then name is null and aliases is null
      when case_page_id is not null then aliases is not null
      else aliases is null
    end
  );

create index revisions_set_page_id_idx on revisions (set_page_id, id desc) where set_page_id is not null;
