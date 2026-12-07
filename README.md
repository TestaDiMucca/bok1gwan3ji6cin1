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

## More docs

- [Simulation and test worlds](docs/simulation.md)
- [Accounts and season publishing](docs/management.md)
- [World map changes](docs/world-map.md)
- [Authoring portrait artwork](docs/portrait-assets.md)
