# Simulation and test worlds

## Seed a league

`npm run setup:league` creates the Continental and Coastal presets with 162 games per club. Add `--short` after `--` for six regular-season games per club, `--league continental` or `--league coastal` for one preset, and `--seed 1234` for repeatable generation. Setup preserves an existing season.

SQLite defaults to `.baseball-data/world.sqlite`. Use the same `BASEBALL_DATA_DIR` for setup, simulation commands, and the server when working with a separate world.

Constant play starts the next round after the current one finishes. Use a fresh world for a dated season.

```sh
BASEBALL_DATA_DIR=.baseball-data/real-time npm run setup:league -- --mode real-time --opening-date 2027-04-01
BASEBALL_DATA_DIR=.baseball-data/monthly npm run setup:league -- --interleague --mode monthly --month 2027-04 --time-zone America/New_York
```

Real-time games start at 1 p.m. in the home venue’s time zone. Monthly mode reserves the final four calendar days for playoffs. `--interleague` provisions both full leagues together. Short leagues play independently.

## Reset or advance a world

Stop the server for that data directory first. Reseeding backs up the existing database to `backups/` and asks for confirmation. Use `--yes` for an unattended run.

```sh
BASEBALL_DATA_DIR=.baseball-data/dev npm run dev:reseed -- --short --league continental --seed 1234
BASEBALL_DATA_DIR=.baseball-data/dev npm run dev:simulate -- --league continental --through-slate 3
BASEBALL_DATA_DIR=.baseball-data/dev npm run dev:simulate -- --league continental --complete-season
```

`--through-slate` advances constant play through that regular-season round. `--complete-season` plays through the selected league’s championship. Paired leagues advance together during the regular season.

For real-time and monthly catch-up tests, reseed with a past `--opening-date` or `--month` and run `npm run dev:simulate -- --league continental --through-now` with the same data directory. This finishes games whose scheduled start has passed and preserves future starts.

League games resume from the last saved pitch. Each league retains detailed play-by-play for its latest 25 completed games. Older games keep their results and box scores.

## Simulation compatibility

A running game stores its fixture, seed, rules, tuning values, engine, and scorer. Recovery regenerates events from the first pitch and checks the saved snapshot at its cursor. A published season records a baseline profile. Compatible profile releases apply the next time a game freezes its inputs, so the season can continue on the same schedule. Engine 7 seasons on `standard-v5` through `standard-v7` pick up `standard-v8` this way.

| Change                                                                 | Where it belongs                                                                                                                                                                              |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Adjust steal rates, pitch command, fatigue, or manager thresholds      | Add a named tuning profile on the same engine. Keep prior profile entries stable, including any defaults they inherit. Try overrides in an exhibition or calibration run first.               |
| Add a small reaction to an existing game event                         | Add a typed option in the relevant policy and enable it through a new profile. Default missing options to the current behavior. Use a stable decision key when the reaction needs randomness. |
| Change only animation, presentation, or playback delay                 | Use the rendering or pacing layer. Those changes can ship independently of game replay.                                                                                                       |
| Change stat credit independently of the game decisions                 | Use a scorer revision if the change alters persisted scoring output.                                                                                                                          |
| Change the game state, event ordering, or replay contract incompatibly | Use an engine revision and keep the prior path available for frozen games.                                                                                                                    |

Use the existing decision points first. Pitch target and execution already have separate draws. Steals have separate attempt and race draws. Manager choices happen at a legal break between batters or half innings, with roster and substitution rules enforced by the game. For example, a manager policy can react to consecutive walks by increasing the urgency of a pitching change at the next legal break. Persist option values or IDs that select deterministic code. The injected injury callback is a test seam. A saved injury policy would use frozen inputs and a dedicated random draw.

Some emergency-role and manager coefficients are still inline. Move them into typed tuning when a feature first needs to adjust them, preserving the exact old value for missing fields. Recorded defensive touches and coverage are part of checkpoint replay. When a fielding change affects an out or a credited touch, verify the actual play and the clean-play reconstruction used to score earned runs.

For a new behavior, capture frozen inputs, checkpoints, and the final result before the change. Compare them with replay after the change. Use a matched seed with the option enabled to verify the new decision, its scoring, and its own restart behavior.

## Test injuries and substitutions

With the server stopped, run `npm run dev:injury -- <player-id> <games-missed>` against the same `BASEBALL_DATA_DIR`. Use a player ID from the team's roster link. The team page shows the remaining games. A game already started keeps its roster and does not count toward the stint. Each subsequent club final serves one game.

Engine 7 adds emergency defensive assignments, league-configured position-player pitching, and fielding records by position. Its standard season profile also generates rare injuries at supported play boundaries and lets managers adjust the next game's starting card for rest, matchups, defense, and batting order. New injuries appear in the play log and on the club's Injured List. The game in which an injury occurs is excluded from the stint. The box score lists starters and substitutions by batting slot.

The emergency lineup scenario under Exhibition starts just before two players switch defensive roles in extra innings. Injured-list selection applies from engine 5 onward.

The `standard-v7` substitution policy values unused fielding coverage and keeps a spare catcher for emergencies. Pinch hitters consider the active opponent after pitching changes. Bullpen decisions balance recent work, expected outing length, and the next three hitters. Handedness is a small factor in who gets selected. It carries no new modifiers to pitch outcomes.

`standard-v8` adds rested starter selection and protects upcoming starters in the bullpen. Starting cards keep a preferred lineup, with catcher rest, DH rotation, and vetted opportunities for reserves whose season performance supports a promotion. In non-DH games, managers favor pinch hitting for a late reliever when the bench and bullpen can cover it. A double switch is considered for a longer outing in a close game when it delays the new pitcher's batting slot and a qualified reserve can cover the removed fielder.

### Repeatable lineup calibration

Run `npm run dev:calibrate` to compare the previous and current profiles across two full calendar seeds under DH and non-DH rules. Use repeatable `--seed N`, `--rules dh` or `--rules non-dh`, and `--profile standard-v8` to narrow the sample. Add `--traditional-extras` to turn off the automatic runner or `--short` for a smoke run. Each run creates a temporary world, uses the normal runner with a deterministic clock, and prints one JSON line per season. The report compares starting cards, workload, substitutions, innings, and scoring. It replays frozen games to count moves whose play logs have expired.

Compare DH results with 2025 for starter usage and lineup churn. Use 2019 play-by-play for pitcher batting and substitution context. NL teams in 2019 played without the modern three-batter minimum, so their raw change frequencies are context for tuning. [Retrosheet game logs](https://www.retrosheet.org/gamelogs/index.html) · [Retrosheet play-by-play](https://www.retrosheet.org/eventfile.htm)

For the initial workload tuning, 300 matched games with roster seed `2025`, alternating DH rules, and game seeds `1000–1299` went from 6.04 to 5.50 innings per start after lowering the hook threshold. On fresh game seeds `6000–6809`, starters averaged 5.68 innings with 46% finishing six. The mixed-rule sample produced 8.58 total runs per game, an 8.0% walk rate, and a 22.5% strikeout rate. The 2025 MLB starter targets are 5.2 innings and about 39% finishing six. [MLB starter usage](https://www.mlb.com/news/paul-depodesta-returns-to-different-game-after-decade-away)

## Fixtures and pacing

`/exhibition`, `/exhibition/tournament`, and `/exhibition/scenarios` run without league setup and reset when the server restarts. Scenarios cover a double play, advancing groundout, cutoff, and outfield assist. Saved league games retain their simulation version.

| Setting                 | Default       | Effect                                                                         |
| ----------------------- | ------------- | ------------------------------------------------------------------------------ |
| `LEAGUE_PITCH_MS`       | 2000          | League pitch delay. Use 0 for batch simulation.                                |
| `LEAGUE_SLATE_PAUSE_MS` | 30000         | Pause between league rounds.                                                   |
| `EXHIBITION_PITCH_MS`   | 1500          | Exhibition pitch delay. Pauses between batters and half innings use 2× and 4×. |
| `LOG_LEVEL`             | `warn` in dev | Set to `info` to include request and polling logs.                             |

For simulation and calibration guidance, see [AGENTS.md](../AGENTS.md) and the [implementation plan](../IMPLEMENTATION_PLAN.md).
