# Algopedia

A wiki of twisty-puzzle algorithms. Enter an alg and the analyzer works out what it does by running it backward from a solved cube, then reports which alg sets (F2L, OLL, PLL) it belongs to. See [docs/design-spec.md](docs/design-spec.md).

## Development

```sh
npm install
npm run dev     # http://localhost:4321
npm test        # analyzer tests
npm run check   # astro check + tsc
```

## Layout

- `src/lib/analyzer/` is the analyzer (layers 0 and 1), shared by the server and the browser. It is the only code that uses cubing.js.
- `src/lib/ui/` renders analysis as HTML for both sides.
- `src/pages/` holds the Astro pages.
- `scripts/gen-facelets.mjs` regenerates `src/lib/analyzer/facelets.ts` from cubing.js's own net, so sticker positions always match its piece numbering. A test checks the committed table is current.
