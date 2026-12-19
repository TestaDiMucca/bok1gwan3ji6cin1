# 扑棍二千 · The Baseball

A local baseball simulator with pitch-by-pitch games and persistent fictional leagues. You can watch exhibition games, follow leagues, and manage teams and seasons. The project uses TypeScript, React, Fastify, and SQLite.

## First setup

Install [nvm](https://github.com/nvm-sh/nvm), then run these commands from the repository root:

```sh
nvm install
nvm use
npm ci
npm run dev
```

Open [Exhibition](http://127.0.0.1:5173/exhibition) to watch a game. The web app runs on port 5173 and proxies the API on port 3000.

To create short preset leagues, stop the server and run:

```sh
npm run setup:league -- --short
npm run dev
```

Open the [league directory](http://127.0.0.1:5173/leagues) to view them. League setup is not required for exhibitions.

## Tests

Run `npm test` for unit tests. Run `npm run test:integration` for tests that use full games, storage or application workflows. Run `npm run test:all` for both groups. The full `npm run check` includes both groups.
