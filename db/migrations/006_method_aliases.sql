-- Method aliases: other names for a method, such as Fridrich for CFOP. They go
-- in the aliases column, as a case's do, so a method revision now always has
-- them (an empty list for none).
alter table revisions drop constraint revisions_names_by_page;

update revisions set aliases = '{}' where method_id is not null and aliases is null;

alter table revisions add constraint revisions_names_by_page check (
  case
    when alg_id is not null then name is null and aliases is null and set_ids is null
    when case_page_id is not null then aliases is not null and set_ids is null
    when set_page_id is not null then aliases is null and set_ids is null
    else name is not null and aliases is not null and set_ids is not null
  end
);
