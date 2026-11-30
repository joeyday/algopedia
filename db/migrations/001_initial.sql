-- Algs are keyed by their canonical sequence, closing rotation included
-- (see "Alternates" in docs/design-spec.md).
create table algs (
  id               bigint generated always as identity primary key,
  canonical        text not null unique,
  created_at       timestamptz not null default now(),
  -- Generated data: the analyzer's output, cached. Recomputed when the
  -- analyzer version changes; never edited by people.
  analysis         jsonb not null,
  analyzer_version integer not null,
  analyzed_at      timestamptz not null default now()
);

-- Every change to an alg's community text is a revision, including the empty
-- one written when the alg is added. Nothing is ever updated in place except
-- the IP hashes, which are cleared after about 30 days.
create table revisions (
  id                  bigint generated always as identity primary key,
  alg_id              bigint not null references algs (id),
  created_at          timestamptz not null default now(),
  body                text not null,
  summary             text not null default '',
  -- What kind of change this was, for history and recent changes.
  kind                text not null default 'edit' check (kind in ('create', 'edit', 'revert')),
  -- For reverts: the revision whose text was restored.
  restores_revision_id bigint references revisions (id),
  -- HMAC of the editor's IP address and of its /24 or /64 prefix. Admin use only.
  ip_hash             bytea,
  ip_prefix_hash      bytea,
  -- Empty until accounts exist; leaves room for them without a migration.
  editor_id           bigint
);

create index revisions_alg_id_idx on revisions (alg_id, id desc);
create index revisions_created_at_idx on revisions (created_at desc);
create index revisions_ip_hash_idx on revisions (ip_hash, created_at) where ip_hash is not null;
create index revisions_ip_prefix_hash_idx on revisions (ip_prefix_hash, created_at) where ip_prefix_hash is not null;
