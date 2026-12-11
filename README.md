# 扑棍二千 · The Baseball

A local baseball simulator with pitch-by-pitch games and persistent fictional leagues. Built with TypeScript, React, Fastify, and SQLite.

## Developer setup

Use the Node version pinned in [`.nvmrc`](.nvmrc). Run these commands from the repo root.

```sh
nvm install
nvm use
npm ci
npm run setup:league -- --short
npm run dev
```

Open the [league directory](http://127.0.0.1:5173/leagues) or [exhibition](http://127.0.0.1:5173/exhibition). League setup is optional for exhibitions. Vite serves the app on port 5173 and proxies the API on port 3000.

## Checks

Use the focused check launcher for changes. Run it without arguments to select a check and enter file paths and an optional test-name filter:

```sh
bash scripts/check.sh
```

For agent-focused checks with command approval enabled, keep this no-argument command unchanged. Write a root `.test.env` and the launcher reads it without executing it:

```text
CHECK=test
FILE=src/server/statistics/reader.test.ts
FILTER=combines transferred credits
```

Use one `FILE=` entry per file. `FILTER=` is optional and only applies to unit and browser tests. Supported checks are `types`, `lint`, `test`, `browser`, `format` (check formatting), `prettier` (format files), and `shell`. The config is ignored by Git; remove it when finished. Without a config file, the launcher uses its interactive menu when a terminal is available. Argument-based forms are available for CI and direct manual use, but each form can require separate command approval:

```sh
bash scripts/check.sh types
bash scripts/check.sh lint src/web/components/league/league-overview.tsx
bash scripts/check.sh format src/web/components/league/league-overview.tsx
bash scripts/check.sh prettier src/web/components/league/league-overview.tsx
bash scripts/check.sh shell scripts/check.sh
bash scripts/check.sh test src/server/statistics/reader.test.ts -t 'combines transferred credits'
bash scripts/check.sh browser tests/browser/league.spec.ts -g 'current round'
```

Use repository-relative file paths. The unit test check accepts `src/**/*.test.ts` and `src/**/*.test.tsx` files; the browser check accepts `tests/browser/*.spec.ts`. Both checks require at least one test file. The browser check keeps the build step and needs an installed Playwright browser. Run `npx playwright install chromium` to install it.

The launcher selects a compatible Node version with nvm when necessary. Browser checks use `/private/tmp/baseball-playwright` when that cache exists, unless `PLAYWRIGHT_BROWSERS_PATH` is set. The launcher prints the command before it runs. For reusable command approval, run `bash` followed by the absolute path to `scripts/check.sh`. Local browser servers may still need permission outside the sandbox.

Reserve `npm run check` and full simulation calibration for slice wrap-up, cleanup, or an explicit request.

## World storage

The first startup registers the existing `world.sqlite` as the default world and creates `installation.sqlite` beside it. Shared accounts, sessions, and editor grants live in the installation catalog. League data, players, managers, artwork, and game checkpoints remain in each world's database. Existing editors receive access to the imported world only; admins retain access to every world.

Before moving existing accounts, startup saves `backups/world-before-installation.sqlite`. Import can resume after an interruption. Back up `installation.sqlite` as well as world directories when preserving a complete installation; a world backup alone does not include current shared credentials.

`GET /api/worlds` lists registered worlds. Scoped APIs use `/api/worlds/<id>/...`; scoped pages use `/worlds/<id>/...`. Existing URLs still address the default world and share its runtime. Manage and Admin home provide cities-only world creation, editor grants, pause/resume, and confirmed deletion. More → Worlds switches the current tab; each unpaused world keeps its own playback host and write worker. World-specific playback and maintenance live under Manage → World. Player generation chooses mapped or abroad origins before names and portraits, with the ratio configured per world.

## More docs

- [Simulation and test worlds](docs/simulation.md)
- [Accounts and season publishing](docs/management.md)
- [World map changes](docs/world-map.md)
- [Authoring portrait artwork](docs/portrait-assets.md)
