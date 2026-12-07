# Working with Joey on Algopedia

Joey is the owner. He's a long-time software engineer and is opinionated about code quality. He's also a serious speedcuber and WCA Delegate who loves FMC, so trust his judgement on cubing notation, alg sets and case naming, and ask him when a cubing question is unclear rather than guessing.

## Code style

- **Standard style.** Joey writes JavaScript in [Standard](https://standardjs.com) style: no semicolons, 2-space indent, single quotes, a space before function parentheses, and so on. It's enforced with [`neostandard`](https://github.com/neostandard/neostandard) (the maintained successor to `standard` and `ts-standard`) plus `eslint-plugin-astro`, so `.astro` frontmatter and `<script>` blocks are covered too. `eslint.config.js` also adds back the type-aware TypeScript rules `ts-standard` had, such as `strict-boolean-expressions` and explicit return types.
- **Keep `npm run lint` passing.** CI runs it alongside `test` and `check`. `npx eslint --fix` handles most style errors, but check its type-assertion and `async` fixes by hand, since those can change behavior.
- **Valid HTML and CSS.** Pages should pass the W3C validators (the [Nu HTML Checker](https://validator.w3.org/nu/) and the [CSS validator](https://jigsaw.w3.org/css-validator/)). Joey isn't always diligent about checking this himself, so do it for him where practical.

## Colors and theming

- **OKLCH.** Write CSS colors as `oklch(L C H)`, not hex, `rgb()` or `hsl()`. Use it for any new or changed color; `src/styles/global.css` still has hex values that can be converted when you're working there (some may need to stay hex if they must match the official cube sticker colors exactly, so check).
- **Uniform palettes.** Build palettes where colors share the same lightness and chroma and vary only the hue, so they read as perceptually even.
- **Dark mode always.** The site has a dark mode, and by default it follows the system theme with `prefers-color-scheme`. A manual toggle can override it, but system is the default. Every new color needs its dark-mode counterpart.

## Backlog

- **Only build issues labeled `ready`.** The backlog is in [GitHub Issues](https://github.com/joeyday/algopedia/issues). An issue is `ready` once it has acceptance criteria and no open questions. If Joey asks you to build one that isn't, say so and work out the criteria with him first, then add them to the issue before you start.
- **Build to the criteria.** Check every acceptance criterion before calling an issue done. If one turns out to be wrong or impossible, raise it with Joey instead of quietly doing something else, and update the issue to match what was agreed.
- **Don't write site copy.** Joey writes all user-facing prose ([#46](https://github.com/joeyday/algopedia/issues/46)). New strings go in `src/copy.ts` with your best plain wording; don't prefix them with `PLACEHOLDER:` or add "Joey to word this" comments. He'll reword them there as he sees fit.

## Git

- **"Commit" means commit and push.** When Joey says commit, push too unless there's a strong reason not to, and always say plainly whether it was pushed.
- **But pushing deploys here.** A push to `dev` deploys dev.algopedia.wiki and a push to `main` deploys production (see the README). That is a strong reason to stop and check: don't push to `main` unless Joey asked for a production release, and say when a push to `dev` will trigger a deploy.

## Secrets

Joey shares credentials with agents through 1Password. Read them from the `Claude Code` vault with `op read "op://xajjpgr6yxttl5nhura6rtd5tu/<item>/<field>"` (always the vault ID, never its name); under T3 Code the service account token is already in the environment. Prefer `op://` references over pasting values or adding new ones to `.env`. If something isn't in the vault, tell Joey which item and field to add; the service account is read-only. Never ask him to paste a secret into the chat.

## Troubleshooting

Never suggest rebooting or logging out of the Mac as a fix. Find the route that doesn't need it: restart the process or daemon, `launchctl kickstart`, `killall`, reload the config. If something truly can't be fixed without a reboot, say so plainly.
