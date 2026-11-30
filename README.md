# Algopedia

A wiki of twisty-puzzle algorithms. Enter an alg and the analyzer works out what it does by running it backward from a solved cube, then reports which alg sets (F2L, OLL, PLL, ZBLL and the 2-look steps) it belongs to. See [docs/design-spec.md](docs/design-spec.md).

## Development

```sh
npm install
npm run db:migrate   # apply db/migrations to DATABASE_URL_DIRECT
npm run dev          # http://localhost:4321
npm test
npm run check        # astro check + tsc
```

Secrets live in `.env` (not committed):

- `DATABASE_URL`: the pooled Neon connection string the app uses.
- `DATABASE_URL_DIRECT`: the direct connection string, for migrations and admin scripts.
- `IP_HASH_KEY`: the HMAC key for hashing editor IPs. Changing it breaks bulk revert by IP for existing edits.
- `EDITING_DISABLED=true` turns off all editing.
- `TRUSTED_PROXY_HOPS`: how many proxies append to `X-Forwarded-For`; `0` (the default) uses the socket address.

Admin scripts: `npm run db:reanalyze` (after bumping `ANALYZER_VERSION`) and `npm run admin:bulk-revert -- --help`. Both run against whatever `.env` points at.

## Environments

- **Local dev** uses the Neon branch `dev`, which is what `.env` points at. `npm run db:refresh` resets it to a fresh copy of production, discarding anything changed on `dev`. It needs `neonctl auth` (or `NEON_API_KEY`).
- **Production** is the Neon branch `main`, served by Cloud Run (GCP project `algopedia`, region `us-east4`) at https://alpha.algopedia.wiki. Its secrets live in Secret Manager, not `.env`.

To ship:

```sh
npm run db:migrate:prod   # only if there are new migrations
npm run deploy            # builds in Cloud Build and deploys the working tree
```

## Layout

- `src/lib/analyzer/` is the analyzer (layers 0 and 1), shared by the server and the browser. It is the only code that uses cubing.js.
- `src/lib/ui/` renders analysis as HTML for both sides.
- `src/lib/server/` holds server-only code: the database, IP hashing, Markdown and the write policy.
- `src/pages/` holds the Astro pages. `alg/[alg].astro` is the alg page, with view, edit, history and diff.
- `config/` holds the protected-page list and the link allowlist.
- `scripts/gen-facelets.mjs` regenerates `src/lib/analyzer/facelets.ts` from cubing.js's own net, so sticker positions always match its piece numbering. A test checks the committed table is current.
