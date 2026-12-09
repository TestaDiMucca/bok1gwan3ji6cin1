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

```sh
npm run check
npx playwright install chromium
npm run test:e2e
```

For repeated browser runs in Codex, use the same runner with different test arguments:

```sh
bash scripts/test-browser.sh
bash scripts/test-browser.sh tests/browser/manager-editor.spec.ts
bash scripts/test-browser.sh tests/browser/management.spec.ts -g 'admin, editor'
```

The runner selects an installed Node 24 through nvm when required. It uses the existing browser cache at `/private/tmp/baseball-playwright` when that directory exists. An explicit `PLAYWRIGHT_BROWSERS_PATH` takes precedence. It passes test arguments to `npm run test:e2e` and keeps the build step.

Use this runner for Codex browser tests. When Codex asks for approval, save the rule for `bash` followed by this script's absolute path. Test filenames and filters can then change without changing the approved prefix. The local browser servers still need permission to run outside the sandbox.

## World storage

The first startup registers the existing `world.sqlite` as the default world and creates `installation.sqlite` beside it. Shared accounts, sessions, and editor grants live in the installation catalog. League data, players, managers, artwork, and game checkpoints remain in each world's database. Existing editors receive access to the imported world only; admins retain access to every world.

Before moving existing accounts, startup saves `backups/world-before-installation.sqlite`. Import can resume after an interruption. Back up `installation.sqlite` as well as world directories when preserving a complete installation; a world backup alone does not include current shared credentials.

`GET /api/worlds` lists registered worlds. Scoped APIs use `/api/worlds/<id>/...`; scoped pages use `/worlds/<id>/...`. Existing URLs still address the default world and share its runtime. Manage and Admin home provide cities-only world creation, editor grants, pause/resume, and confirmed deletion. More → Worlds switches the current tab; each unpaused world keeps its own playback host and write worker. World-specific playback and maintenance live under Manage → World. Player generation chooses mapped or abroad origins before names and portraits, with the ratio configured per world.

## More docs

- [Simulation and test worlds](docs/simulation.md)
- [Accounts and season publishing](docs/management.md)
- [World map changes](docs/world-map.md)
- [Authoring portrait artwork](docs/portrait-assets.md)
