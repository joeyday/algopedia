-- Solve methods (issue #39): CFOP, Roux, ZB and so on. Unlike sets and cases a
-- method doesn't come from the engine; anyone can create one, and its first
-- revision ('create') is written with its row. Its page lives at its current
-- name, which is held in its revisions like a set's or a case's.
create table methods (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now()
);

-- Method revisions share the revisions table too, so the abuse controls see
-- every edit. A method revision is the whole record: its name (required), the
-- ids of the alg sets it uses in order, and its community text.
alter table revisions
  add column method_id bigint references methods (id),
  add column set_ids text[],
  drop constraint revisions_one_page,
  drop constraint revisions_names_by_page,
  add constraint revisions_one_page check (num_nonnulls(alg_id, case_page_id, set_page_id, method_id) = 1),
  add constraint revisions_names_by_page check (
    case
      when alg_id is not null then name is null and aliases is null and set_ids is null
      when case_page_id is not null then aliases is not null and set_ids is null
      when set_page_id is not null then aliases is null and set_ids is null
      else name is not null and aliases is null and set_ids is not null
    end
  );

create index revisions_method_id_idx on revisions (method_id, id desc) where method_id is not null;
