-- Page ids are now filled (010_page_ids.ts), so they're required, and every
-- set and case a record is kept for is a page of its own kind.
alter table algs alter column page_id set not null;
alter table methods alter column page_id set not null;

-- One id space: a case id names one case on the whole site, not one per set.
alter table case_pages add constraint case_pages_case_id_key unique (case_id);
alter table case_pages add constraint case_pages_case_id_fkey foreign key (case_id) references pages (id);
alter table set_pages add constraint set_pages_set_id_fkey foreign key (set_id) references pages (id);

-- Every case has its row and key, and a key is one case.
alter table case_pages alter column case_key set not null;
alter table case_pages add constraint case_pages_set_key_key unique (set_id, case_key);
