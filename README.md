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
- `DEPLOY_ENV`: `local` (the default), `dev` or `prod`. `scripts/deploy.sh` sets it on each deploy, and the Docker image defaults to `prod`. Dev-only pages, such as `/diagram-test`, return 404 in `prod`.

Admin scripts: `npm run db:reanalyze` (after bumping `ANALYZER_VERSION`) and `npm run admin:bulk-revert -- --help`. Both run against whatever `.env` points at.

## Environments

Each deployed environment is its own GCP project, and each has a long-lived git branch. A push to that branch deploys it through GitHub Actions ([.github/workflows/deploy.yml](.github/workflows/deploy.yml)): test, check, build the image, apply migrations, then deploy to Cloud Run.

| Environment | Git branch | GCP project | Neon branch | URL |
| --- | --- | --- | --- | --- |
| Local | any | none | `dev` | http://localhost:4321 |
| Dev | `dev` | `algopedia-dev` | `dev` | https://dev.algopedia.wiki (alpha.algopedia.wiki redirects there) |
| Production | `main` | `algopedia` | `main` | https://algopedia-329676455890.us-east4.run.app (algopedia.wiki at go-live) |

- Local and deployed dev share the Neon `dev` branch. `npm run db:refresh` resets it to a fresh copy of production, discarding anything changed on `dev`, including migrations applied there but not yet in production; the next deploy of `dev` reapplies them. It needs `neonctl auth` (or `NEON_API_KEY`).
- Deployed secrets live in each project's Secret Manager, not `.env`.
- `/diagram-test` (the diagram lab, for the #48 diagram decisions) is served locally and on dev only. Nothing links to it and it's marked `noindex`.
- To ship: merge to `dev` to try it on dev.algopedia.wiki, then merge `dev` into `main` for production. `npm run db:migrate:prod` still applies production migrations by hand if you need it.

## Layout

- `src/lib/analyzer/` is the analyzer (layers 0 and 1), shared by the server and the browser. It is the only code that uses cubing.js.
- `src/lib/ui/` renders analysis as HTML for both sides.
- `src/lib/server/` holds server-only code: the database, IP hashing, Markdown and the write policy.
- `src/pages/` holds the Astro pages. `alg/[alg].astro` is the alg page, `set/[set]/index.astro` the set page, `set/[set]/[case].astro` the case page and `method/[method].astro` the method page, each with view, edit, history and diff. `method/index.astro` lists methods and creates them. `search.astro` is site-wide search (see "Search" in the design spec); its words are split in Postgres by `search_terms` (migration 008), and `src/lib/search-query.ts` reads the query.
- `config/` holds the protected-page list and the link allowlist.
- `src/lib/diagram-engine/` is the new case-diagram renderer (no DOM, so it runs on both sides) with its options and presets, color-vision simulation, c3 color naming and the #48 research's computed checks. Site pages still use `renderDiagram()` in `src/lib/analyzer/diagram.ts`; the engine's Today preset draws the same thing.
- `src/lib/diagram-lab/` is the browser code of the diagram lab, and `src/lib/server/diagram-lab.ts` builds the cases it draws.
- `scripts/gen-c3.mjs` regenerates `src/lib/diagram-engine/c3-data.ts` from c3's `c3_data.json`. Third-party licenses are in `THIRD_PARTY_NOTICES.md`.
- `scripts/gen-facelets.mjs` regenerates `src/lib/analyzer/facelets.ts` from cubing.js's own net, so sticker positions always match its piece numbering. A test checks the committed table is current.
