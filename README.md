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

Admin scripts: `npm run db:reanalyze` (after bumping `ANALYZER_VERSION`; the deploy workflow also runs it after every Cloud Run deploy), `npm run admin:bulk-revert -- --help` and `npm run admin:rebuild-addresses` (after changing the groupings in `src/lib/analyzer/sets.ts`, which move case URLs). All run against whatever `.env` points at.

## Environments

Each deployed environment is its own GCP project, deployed through GitHub Actions ([.github/workflows/deploy.yml](.github/workflows/deploy.yml)): lint, test, check, build the image, apply migrations, then deploy to Cloud Run. A push to `main` deploys dev, and a release tag deploys production. Nothing else deploys.

The same checks run on every pull request ([.github/workflows/ci.yml](.github/workflows/ci.yml)). `main` is protected: changes land only through a pull request whose checks passed on a branch that's up to date with `main`, and nobody can push to it directly or force-push.

| Environment | Deployed from | GCP project | Neon branch | URL |
| --- | --- | --- | --- | --- |
| Local | any branch | none | `dev` | http://localhost:4321 |
| Dev | `main` | `algopedia-dev` | `dev` | https://dev.algopedia.wiki (alpha.algopedia.wiki redirects there) |
| Production | `v*` tags | `algopedia` | `main` | https://algopedia-329676455890.us-east4.run.app (algopedia.wiki at go-live) |

- Local and deployed dev share the Neon `dev` branch. `npm run db:refresh` resets it to a fresh copy of production, discarding anything changed on `dev`, including migrations applied there but not yet in production; the next dev deploy reapplies them. It needs `neonctl auth` (or `NEON_API_KEY`).
- Deployed secrets live in each project's Secret Manager, not `.env`.
- `/diagram-test` (the diagram lab, for the #48 diagram decisions) is served locally and on dev only. Nothing links to it and it's marked `noindex`.
- Each project trusts only its own refs of this repo through Workload Identity Federation (`main` for dev, tags starting with `v` for production), and the GitHub environments `dev` and `production` are limited to the same refs.
- Re-running the workflow by hand (Actions → Deploy → Run workflow) redeploys dev on `main`, or a release on its `v*` tag. It fails on any other ref.

### Releasing

Only Joey merges pull requests and releases. Agents never merge a PR, approve one, or enable auto-merge. When a change should reach dev, an agent opens a pull request against `main` and Joey merges it. Agents also never create a release tag or GitHub Release unless Joey asks for a production release.

A merged pull request ships to dev.algopedia.wiki. To release that to production, tag the commit `v` plus the date and that day's release number, starting at 1: `v2026.12.08.1`, then `v2026.12.08.2` for a second release the same day. Push the tag, or publish a GitHub Release that creates it:

```sh
git tag v2026.12.08.1 && git push origin v2026.12.08.1
# or
gh release create v2026.12.08.1 --target main --generate-notes
```

The deploy rebuilds the image from the tagged commit and applies production's migrations. Production can be several releases behind dev, so each migration has to work with the previous release's code. `npm run db:migrate:prod` still applies production migrations by hand if you need it.

A hotfix doesn't have to wait for `main`: branch off the last release tag, fix it there, and tag that branch's commit with the next version. Pushing the branch deploys nothing; the tag deploys it. Then open a pull request to merge the fix into `main` too, so the next release keeps it.

```sh
git switch -c hotfix v2026.12.08.1
# fix, commit
git tag v2026.12.08.2 && git push origin hotfix v2026.12.08.2
```

## Layout

- `src/lib/analyzer/` is the analyzer (layers 0 and 1), shared by the server and the browser. It is the only code that uses cubing.js.
- `src/lib/ui/` renders analysis as HTML for both sides.
- `src/lib/server/` holds server-only code: the database, IP hashing, Markdown and the write policy.
- `src/pages/` holds the Astro pages. `alg/[alg].astro` is the alg page, `set/[set]/index.astro` the set page, `set/[set]/[case].astro` the case page (which also serves a set's group pages, and `set/[set]/[case]/[...rest].astro` those below the first level) and `method/[method].astro` the method page, each with view, edit, history and diff. `method/index.astro` lists methods and creates them. `search.astro` is site-wide search (see "Search" in the design spec); its words are split in Postgres by `search_terms` (migration 008), and `src/lib/search-query.ts` reads the query.
- `config/` holds the protected-page list and the link allowlist.
- `src/lib/diagram-engine/` is the new case-diagram renderer (no DOM, so it runs on both sides) with its options and presets, color-vision simulation, c3 color naming and the #48 research's computed checks. Site pages still use `renderDiagram()` in `src/lib/analyzer/diagram.ts`; the engine's Today preset draws the same thing.
- `src/lib/diagram-lab/` is the browser code of the diagram lab, and `src/lib/server/diagram-lab.ts` builds the cases it draws.
- `scripts/gen-c3.mjs` regenerates `src/lib/diagram-engine/c3-data.ts` from c3's `c3_data.json`. Third-party licenses are in `THIRD_PARTY_NOTICES.md`.
- `scripts/gen-facelets.mjs` regenerates `src/lib/analyzer/facelets.ts` from cubing.js's own net, so sticker positions always match its piece numbering. A test checks the committed table is current.
