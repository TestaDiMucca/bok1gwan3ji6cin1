# The Baseball

A local baseball simulator in development. The fixed test fixture at `/exhibition` shows two preset lineups and waits for a spectator to select **Start exhibition**. The server advances the seeded game pitch by pitch, even after viewers leave. The live diamond shows fielders, runners, and ball movement alongside a live box score. The completed game also has a pitch log. All viewers share the in-memory result. Restart the server to reset the fixture.

## Run locally

Use Node 24 LTS. The selected patch is in `.nvmrc`. If you use `nvm`, run `nvm install` and `nvm use` from this directory first.

```sh
npm ci
npm run dev
```

Open [the development exhibition](http://127.0.0.1:5173/exhibition), also printed at startup. Vite serves the page with hot reload and the Fastify API listens on port 3000 by default. The API and web process labels are colored in terminals that support color.

The live view pairs an angled field with a strike zone viewed from behind home plate. The strike zone shows numbered, tapered pitch traces and results for the at-bat. The field shows pitches reaching the catcher, throws on groundouts and forces at second, and returns from the outfield as runners reach their awarded bases. Hover over a runner to see their name. The box score reports ground balls as a share of fair contact. Launch angle bands use MLB's published guidelines. [MLB launch angle glossary](https://www.mlb.com/glossary/statcast/launch-angle)

The live scorebug shows the inning, count, outs, and occupied bases. The ball-in-play card keeps the latest contact result visible between pitches. Live and final line scores include runs, hits, and errors. Exhibition errors stay at zero until fielding errors are modeled. [MLB line-score example](https://www.mlb.com/gameday/rays-vs-yankees/2026/09/24/823493/live)

The box score follows the batting team. Select either team to view its batting and pitching totals through the current half-inning. AVG is for this game. Play logs use TOP and BOT for each half-inning. If the connection drops, the last snapshot stays visible behind a reconnect message while the browser retries.

Development API logs use readable terminal output and default to warnings and errors. Set `LOG_LEVEL=info` when you want to see request logs, including exhibition polling. The built server uses structured logs.

The exhibition waits 1.5 seconds between pitches to the same batter, 3 seconds between batters, and 6 seconds between half innings by default. Set `EXHIBITION_PITCH_MS` to change the base interval in milliseconds. The other pauses scale to two and four times that interval, and the same seed and rules apply at any speed.

```sh
npm run build
npm start
```

Open [the built exhibition](http://127.0.0.1:3000/exhibition). Set `PORT` to change the API or built app port. The built app listens on loopback by default. Set `HOST=0.0.0.0` to make it reachable on a trusted local network.

## Checks

```sh
npm run check
npx playwright install chromium
npm run test:e2e
```

`npm run check` runs strict TypeScript, ESLint with a cyclomatic complexity cap of 15 for production functions, Vitest, and the build. The browser test runs the packaged server at accelerated speed on port 4417 and checks shared start, live animation, reconnecting, reduced motion, and the final box score.
