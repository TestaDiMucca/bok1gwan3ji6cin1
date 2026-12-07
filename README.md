# 扑棍二千 - The Baseball

A local baseball simulator in development. The fixed test fixture at `/exhibition` shows two preset lineups and waits for a spectator to select **Start exhibition**. The server advances the seeded game pitch by pitch, even after viewers leave. The live diamond shows fielders, runners, and ball movement alongside a live box score. The completed game also has a pitch log. All viewers share the in-memory result. Restart the server to reset the fixture.

## Run locally

Use Node 24 LTS. The selected patch is in `.nvmrc`. If you use `nvm`, run `nvm install` and `nvm use` from this directory first.

```sh
npm ci
npm run dev
```

Vite serves the browser with hot reload and the Fastify API listens on port 3000 by default. Dev startup prints links to the league and exhibition. The API and web process labels are colored in terminals that support color.

## Set up the leagues

```sh
npm run setup:league
```

The setup command provisions both standalone leagues in one world. Continental has ten clubs and uses the automatic runner in regular-season extras. Coastal has twelve clubs and uses standard extra innings. Pass `--league continental` or `--league coastal` to provision one preset. Each full league has 25-player rosters and 162 games per club.

Open the [league directory](http://127.0.0.1:5173/leagues) in development, or the [built app](http://127.0.0.1:3000/). Use the league switcher to move between schedules, standings, and leaders. Legacy `/league` links still open Continental.

The league overview lists its playing rules. Switch between Past, Current, and Upcoming slates, or open a club to see its schedule, recent results, and roster. Each player links to their regular-season totals and any seeded traits. The batting and pitching leaderboards include OBP and ERA, with ten rows per stat and one summary row when a tie crosses the cutoff.

Select the header of a schedule card to watch a game or revisit its final box score. **Playoffs** opens the four-team bracket after the regular season. Full seasons use best-of-three semifinals and a best-of-five final. Short seasons use single-game semifinals and a best-of-three final. The host resumes from saved pitches after a restart and keeps the champion available once the season ends. The latest 25 completed games across both phases retain detailed play-by-play. Older games retain their final box scores and contribution to season totals.

Setup writes `.baseball-data/world.sqlite` by default. Set `BASEBALL_DATA_DIR` for both setup and the server to use another directory. A repeat setup reopens the same season with its original seed, rosters, and schedule. For a six-game season in a separate local directory, run `BASEBALL_DATA_DIR=.baseball-data/short npm run setup:league -- --short`, then start the server with the same `BASEBALL_DATA_DIR`. Pass `--seed 1234` after `--` to control roster and schedule generation.

Choose a clock when creating a season in a fresh world. Pick an opening date or month appropriate for the host. Start the server with the same data directory.

```sh
BASEBALL_DATA_DIR=.baseball-data/real-time npm run setup:league -- --mode real-time --opening-date 2027-04-01
BASEBALL_DATA_DIR=.baseball-data/monthly npm run setup:league -- --interleague --mode monthly --month 2027-04 --time-zone America/New_York
```

The default mode is constant play. Real-time starts are at 1 p.m. in the home venue’s time zone. Monthly play reserves the last four calendar dates for playoffs. The `--interleague` option publishes both full leagues together in a world without a league schedule. The paired leagues share 360 games, and each eligible club plays 162 games with 81 home dates. Short leagues play independently.

League games default to a two-second base pitch delay, a four-second base between batters, eight seconds between half-innings, and a 30-second break between slates. Seeded timing profiles can lengthen pitches within an at-bat up to twice the base and batter changes up to 25%. Older rosters with no timing profile use the base delays. Set `LEAGUE_PITCH_MS` and `LEAGUE_SLATE_PAUSE_MS` to override the defaults in milliseconds. Zero pitch delay runs games in bounded batches for testing. Hover a live or final schedule card, or select **Innings**, to see its inning-by-inning score. Previously published short schedules keep their original length.

### Rebuild or advance a development world

Stop the server for the selected `BASEBALL_DATA_DIR` before running either development command. `dev:reseed` accepts the setup options, asks for confirmation, and saves any existing `world.sqlite` in the world's `backups/` directory. Use `--yes` to confirm from a script. Choose `--opening-date` or `--month` to seed a past calendar for catch-up testing.

```sh
BASEBALL_DATA_DIR=.baseball-data/dev npm run dev:reseed -- --short --league continental --seed 1234 --yes
BASEBALL_DATA_DIR=.baseball-data/dev npm run dev:simulate -- --league continental --through-slate 3
BASEBALL_DATA_DIR=.baseball-data/dev npm run dev:simulate -- --league continental --complete-season
```

In constant mode, `--through-slate` completes that regular-season slate, and `--complete-season` plays through the championship. A paired regular season advances both leagues and records each shared fixture once. The championship command finishes the selected league's bracket.

```sh
BASEBALL_DATA_DIR=.baseball-data/monthly npm run dev:reseed -- --yes --short --league continental --mode monthly --month 2025-04 --time-zone America/New_York
BASEBALL_DATA_DIR=.baseball-data/monthly npm run dev:simulate -- --league continental --through-now
```

For real-time or monthly leagues, `--through-now` finishes games whose saved first pitch is at or before the command's invocation time. The server starts later games at their published first-pitch times. Rerun a command or restart the server to resume from the last committed pitch.

## Watch the exhibition

Open [the development exhibition](http://127.0.0.1:5173/exhibition) to run the separate in-memory fixture.

Choose [Exhibition tournament](http://127.0.0.1:5173/exhibition/tournament) and select **Start tournament** to run a four-team bracket with three-inning games. It uses single-game semifinals and a best-of-three final. The tournament is shared among spectators and resets on server restart.

Open [featured plays](http://127.0.0.1:5173/exhibition/scenarios) to start a game just before a recorded double play, advancing groundout, cutoff, or outfield assist. Existing seasons and featured plays keep their recorded engine. The main exhibition and newly seeded seasons use version 3.

The live view pairs an angled field with a strike zone viewed from behind home plate. The strike zone shows numbered, tapered pitch traces and results for the at-bat. The field shows pitches reaching the catcher, defensive throws, and baserunner movement. Hover over a runner to see their name. Launch angle bands use MLB's published guidelines. [MLB launch angle glossary](https://www.mlb.com/glossary/statcast/launch-angle)

The live scorebug shows the inning, count, outs, and occupied bases. The ball-in-play card keeps the latest contact result visible between pitches. Live and final line scores include runs, hits, and errors.

The box score follows the batting team. Select either team to see its batting and pitching totals, batting notes, and pitching notes. AVG, OBP, OPS, and ERA in the box score are game rates. A muted dash indicates an unavailable stat. Play logs use TOP and BOT for each half-inning. If the connection drops, the last snapshot stays visible behind a reconnect message while the browser retries.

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

`npm run check` runs strict TypeScript, ESLint with a cyclomatic complexity cap of 15 for production functions, Vitest, and the build. Browser tests serve the built app on port 4417 with a temporary short league. They cover league and schedule navigation, plus shared exhibition start, live animation, reconnecting, reduced motion, and the final box score.
