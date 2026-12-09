-- Case addresses (issue #73): the paths below /set/<set>/ that reach a case,
-- stored so that looking a case up is one query and never reads revision
-- histories. A case's addresses come from its name and aliases, the names of
-- its set and of the groups on its path (see "Case addresses" in
-- docs/design-spec.md). The table is filled by saves, and rebuilt from history
-- by scripts/rebuild-addresses.ts, which the 009_case_addresses.ts migration
-- step runs right after this one.
create table case_addresses (
  set_id       text    not null,
  -- The path's segments compared as case names are (an underscore is a space,
  -- capitalization is ignored), joined by slashes. At most one row per key, so
  -- a key leads to exactly one case.
  key          text    not null,
  case_id      text    not null,
  -- The path as it's spelled, with spaces, segments joined by slashes.
  spelling     text    not null,
  -- Current while its case still claims it, else former: it still leads to the
  -- case, until another claims it.
  is_current   boolean not null,
  -- The case's canonical URL, as opposed to an alias. At most one per case.
  is_canonical boolean not null default false,
  primary key (set_id, key),
  constraint case_addresses_canonical_is_current check (not is_canonical or is_current)
);

create unique index case_addresses_canonical_idx on case_addresses (set_id, case_id) where is_canonical;
