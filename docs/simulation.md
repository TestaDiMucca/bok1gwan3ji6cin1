# Simulation and test worlds

## Seed a league

`npm run setup:league` creates the Continental and Coastal presets with 162 games per club. Add `--short` after `--` for six regular-season games per club, `--league continental` or `--league coastal` for one preset, and `--seed 1234` for repeatable generation. Setup preserves an existing season.

SQLite defaults to `.baseball-data/world.sqlite`. Use the same `BASEBALL_DATA_DIR` for setup, simulation commands, and the server when working with a separate world.

Constant play starts the next round after the current one finishes. Use a fresh world for a dated season.

```sh
BASEBALL_DATA_DIR=.baseball-data/real-time npm run setup:league -- --mode real-time --opening-date 2027-04-01
BASEBALL_DATA_DIR=.baseball-data/monthly npm run setup:league -- --interleague --mode monthly
```

New real-time games start at 1 p.m. in the host timezone. Every club in a new season snapshots the same host timezone. Existing published calendars and their later playoff starts retain their saved timezone values. Cities and worlds have no separate timezone setting. Monthly mode starts its first season next month. The first day is an off day. The final four days are for playoffs. After the market closes, the next season publishes when all clubs are ready. Roster repair can need commissioner action. `--interleague` provisions both full leagues together. Short leagues play independently.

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

A running game stores its fixture, seed, rules, tuning values, engine, and scorer. Recovery regenerates events from the first pitch and checks the saved snapshot at its cursor. A published season records a baseline profile. Compatible profile releases apply the next time a game freezes its inputs, so the season can continue on the same schedule. Engine 7 seasons on `standard-v5` through `standard-v8` pick up `standard-v9` this way.

| Change                                                                 | Where it belongs                                                                                                                                                                              |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Adjust steal rates, pitch command, fatigue, or manager thresholds      | Add a named tuning profile on the same engine. Keep prior profile entries stable, including any defaults they inherit. Try overrides in an exhibition or calibration run first.               |
| Add a small reaction to an existing game event                         | Add a typed option in the relevant policy and enable it through a new profile. Default missing options to the current behavior. Use a stable decision key when the reaction needs randomness. |
| Change only animation, presentation, or playback delay                 | Use the rendering or pacing layer. Those changes can ship independently of game replay.                                                                                                       |
| Change stat credit independently of the game decisions                 | Use a scorer revision if the change alters persisted scoring output.                                                                                                                          |
| Change the game state, event ordering, or replay contract incompatibly | Use an engine revision and keep the prior path available for frozen games.                                                                                                                    |

Use the existing decision points first. Pitch target and execution already have separate draws. Steals have separate attempt and race draws. Manager choices happen at a legal break between batters or half innings, with roster and substitution rules enforced by the game. For example, a manager policy can react to consecutive walks by increasing the urgency of a pitching change at the next legal break. Persist option values or IDs that select deterministic code. The injected injury callback is a test seam. A saved injury policy would use frozen inputs and a dedicated random draw.

`standard-v9` can generate ground-ball triple plays, tag-ups from first or second, caught foul popups, and infield-fly declarations. A dropped infield fly keeps the runners in place. The game records these plays for scoring and replay. These options are absent from older frozen games. New exhibition games use the `standard-v5` baseline with these options. Named scenarios keep their own tuning.

Engine 8, scorer 4, and `standard-v10` use a two-disengagement limit and record pickoffs, balks, wild pitches, passed balls, and supported simultaneous steals. The initial incident rates are provisional. Full calibration is deferred to the slice wrap-up. Uncaught third strikes are disabled pending runner timing work. Existing seasons keep their engine and scorer. Started games keep their frozen inputs.

New seasons use engine 9, scorer 5, and `standard-v12`. Managers can call for four intentional pitches before an eligible plate appearance. These pitches cannot be hit or become wild pitches or passed balls. The decision rates are provisional. Older seasons keep their engine and scorer.

The `standard-v11` profile lets the Homesick quirk add a hot-form effect when a player is on the home team. The effect follows the player's quirk strength and the normal form limits. It does not change the saved hot-streak state. A started game keeps its frozen tuning.

The `standard-v12` profile adds composure checks. After a played game, a player with composure above 8 on the 10-point scale has a 25% chance to end a cold streak. When a pitcher with composure below 3 has more than two runs charged in one inning, each scoring event can make the pitcher shaken. The initial chance is 25%. Shaken form uses a 0.09 cold modifier until the game ends. These values are provisional. The scorecard assigns runs to the responsible pitcher. A new game in an engine 9 season that used `standard-v11` freezes `standard-v12`; a started game keeps its frozen profile.

The `standard-v16` profile advances the forced runners on a groundout at first when fewer than two outs precede the play. A runner who is not forced stays in place. A groundout for the third out does not advance runners. Older frozen profiles keep their original behavior. New engine 9 games in seasons that use `standard-v11` through `standard-v15` freeze `standard-v16`.

The `standard-v16` game modifier policy adds Blowout and Losing the Ball. Blowout selects one team before the game and reduces its pitchers' zone and whiff rates by 30%. Losing the Ball increases fielding misplay and throwing error rates by 10%. The game stores the selected modifier and its values.

The Small baller manager quirk increases the chance of eligible bunt and steal attempts by up to 50%. Quirk strength sets the increase. It does not change the chance of a successful attempt. The policy is frozen with the manager for new `standard-v16` games.

The Hothead player quirk can cause an ejection after a close called strike or a close fourth ball. The chance is 10% for each eligible call. A close pitch is within 0.1 normalized units of the strike-zone edge. The game records the call before the ejection and replaces the player before the next pitch. A replacement for an ejected player is a mandatory manager change.

The Mediator manager quirk has a 40% chance to prevent a player ejection. The manager Hothead quirk has a 40% chance to add a manager ejection after a player ejection. A manager cannot have both quirks. An ejected manager has no further effect on the game. Tinker increases matchup pinch-hit opportunities. Wildcard increases the chance of a game modifier by 20%.

Managers can give a starting pitcher more time to complete a shutout, no-hitter, or perfect-game bid. A manager with Team-first does not use this extra allowance. Injury and mandatory changes still take priority.

New Sun-tier parks can receive the Event venue quirk. Its strength adds up to 4% to automatic club revenue potential. New club-season funding records the park revision and the resulting budget. Existing allocations and manual budgets do not change.

New Earth-tier parks have a 10% chance of Lumpy grass. New Moon-tier parks have a 30% chance. Sun-tier parks do not generate this quirk. Lumpy grass increases the chance of a ground-ball handling misplay by 15%. A deep center-field wall increases the chance of Triples alley. This quirk reduces outfield range on deep balls near center field and can turn an uncaught deep ball into a triple.

Momentum uses the player's most recent completed appearance. A hit can improve batting contact in the next game. An individual shutout can improve pitching command. The game freezes this history with the roster. A combined shutout does not qualify.

Extra pitching statistics include individual shutouts, no-hitters, and perfect games. Combined performances count for the team, not for an individual pitcher. Historical values remain unknown when the saved game data is not sufficient.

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

The rare-player generation check used the same short-season fixtures and `standard-v8` profile with the prior generator as baseline, then the 2% elevated-trait and 0.1% secondary-role candidate. Each row contains 30 games; fresh seeds are 4117 and 4219. The DH sample uses the 2025 reference context with the automatic runner; the non-DH sample uses the 2019 reference context and traditional extras. Hit mix is singles/doubles/triples/home runs as a share of hits. These small samples are a regression check, not a precise estimate of rare-player effects: none of the four candidate rosters included a two-way player.

| Rules and seed     | Generator | Runs per club game | K/PA | BB/PA | HR/PA | Hit mix             |
| ------------------ | --------- | -----------------: | ---: | ----: | ----: | ------------------- |
| 2025 MLB reference | Actual    |              4.447 | .222 |  .084 |  .031 | .651/.193/.016/.141 |
| DH 2025            | Baseline  |              4.717 | .210 |  .093 |  .036 | .634/.193/.015/.158 |
| DH 2025            | Candidate |              4.750 | .209 |  .093 |  .037 | .627/.199/.015/.159 |
| DH 4117            | Both      |              4.967 | .221 |  .082 |  .033 | .670/.179/.014/.137 |
| 2019 MLB reference | Actual    |              4.830 | .230 |  .085 |  .036 | .617/.203/.019/.161 |
| Non-DH 2019        | Baseline  |              4.200 | .237 |  .094 |  .028 | .669/.187/.010/.134 |
| Non-DH 2019        | Candidate |              4.150 | .237 |  .094 |  .028 | .672/.183/.012/.132 |
| Non-DH 4219        | Both      |              4.700 | .218 |  .085 |  .031 | .610/.239/.013/.137 |
| DH 20              | Baseline  |              4.367 | .208 |  .088 |  .029 | .639/.201/.026/.133 |
| DH 20              | Candidate |              4.350 | .208 |  .089 |  .029 | .639/.202/.026/.134 |
| DH 5               | Baseline  |              4.350 | .201 |  .090 |  .033 | .628/.211/.015/.146 |
| DH 5               | Candidate |              4.317 | .201 |  .090 |  .033 | .630/.209/.015/.146 |
| Non-DH 23          | Baseline  |              4.583 | .237 |  .082 |  .035 | .641/.176/.020/.163 |
| Non-DH 23          | Candidate |              4.617 | .237 |  .082 |  .035 | .641/.178/.020/.162 |
| Non-DH 54          | Baseline  |              3.633 | .228 |  .086 |  .031 | .622/.215/.011/.152 |
| Non-DH 54          | Candidate |              3.617 | .227 |  .087 |  .030 | .625/.214/.011/.150 |

Reference rates are derived from [2025 MLB totals from Baseball Savant](https://baseballsavant.mlb.com/league?season=2025&view=gamelogs) and [2019 MLB totals from Baseball-Reference](https://www.baseball-reference.com/tools/share.fcgi?id=4zu0j). The 2019 aggregate includes both DH and non-DH games, so it is context rather than a direct non-DH target.
Seeds 20 and 23 were selected because their candidate rosters contain a two-way position player and a two-way pitcher respectively; 5 and 54 are fresh seeds with the same respective secondary roles. Those rosters do not guarantee a secondary-role appearance, so the targeted substitution tests also exercise both roles and replay.

For the initial workload tuning, 300 matched games with roster seed `2025`, alternating DH rules, and game seeds `1000–1299` went from 6.04 to 5.50 innings per start after lowering the hook threshold. On fresh game seeds `6000–6809`, starters averaged 5.68 innings with 46% finishing six. The mixed-rule sample produced 8.58 total runs per game, an 8.0% walk rate, and a 22.5% strikeout rate. The 2025 MLB starter targets are 5.2 innings and about 39% finishing six. [MLB starter usage](https://www.mlb.com/news/paul-depodesta-returns-to-different-game-after-decade-away)

### Slice 1 play calibration

The `standard-v9` candidate was compared with `standard-v8` over full 810-game Continental regular seasons. Seed 2025 was the matched seed and 4117 was the fresh seed. The DH samples use 2025 as the reference. The non-DH samples use 2019 as context. Both samples use the regular-season automatic runner. The 2019 totals include DH games and are not a direct non-DH target. The hit mix is singles, doubles, triples, and home runs as shares of hits.

| Rules and seed | Profile | Runs per club game | K/PA | BB/PA | HR/PA | Hit mix             |
| -------------- | ------- | -----------------: | ---: | ----: | ----: | ------------------- |
| DH 2025        | v8      |              4.361 | .216 |  .085 |  .032 | .644/.197/.015/.143 |
| DH 2025        | v9      |              4.330 | .215 |  .085 |  .032 | .645/.198/.014/.143 |
| DH 4117        | v8      |              4.415 | .223 |  .085 |  .032 | .648/.193/.015/.145 |
| DH 4117        | v9      |              4.398 | .222 |  .085 |  .033 | .648/.191/.015/.146 |
| Non-DH 2025    | v8      |              3.965 | .230 |  .082 |  .030 | .656/.191/.014/.139 |
| Non-DH 2025    | v9      |              4.036 | .229 |  .082 |  .030 | .651/.196/.014/.140 |
| Non-DH 4117    | v8      |              4.078 | .238 |  .082 |  .030 | .658/.188/.015/.139 |
| Non-DH 4117    | v9      |              4.031 | .236 |  .081 |  .030 | .658/.189/.015/.139 |

The 2025 DH reference is 4.447 runs per club game, .222 K/PA, .084 BB/PA, and .031 HR/PA. The 2019 aggregate reference is 4.830 runs, .230 K/PA, .085 BB/PA, and .036 HR/PA. Reference hit mixes are in the calibration table above. [2025 MLB totals](https://baseballsavant.mlb.com/league?season=2025&view=gamelogs) · [2019 MLB totals](https://www.baseball-reference.com/tools/share.fcgi?id=4zu0j)

The 2025 candidate samples used the triple-play, tag-up, and caught-foul options before infield-fly declarations were enabled. A 30-seed matched game test found no change to positions or box-score totals from the infield-fly option. The fresh-seed candidate included the option. The matched run changes were −0.031 runs per club game with DH and +0.071 without DH; the fresh changes were −0.017 and −0.047. These samples do not replace the planned full calibration pass.

## Fixtures and pacing

`/exhibition`, `/exhibition/tournament`, and `/exhibition/scenarios` run without league setup and reset when the server restarts. Scenarios cover a double play, advancing groundout, cutoff, and outfield assist. Saved league games retain their simulation version.

| Setting                 | Default       | Effect                                                                         |
| ----------------------- | ------------- | ------------------------------------------------------------------------------ |
| `LEAGUE_PITCH_MS`       | 2000          | League pitch delay. Use 0 for batch simulation.                                |
| `LEAGUE_SLATE_PAUSE_MS` | 30000         | Pause between league rounds.                                                   |
| `EXHIBITION_PITCH_MS`   | 1500          | Exhibition pitch delay. Pauses between batters and half innings use 2× and 4×. |
| `LOG_LEVEL`             | `warn` in dev | Set to `info` to include request and polling logs.                             |

For simulation and calibration guidance, see [AGENTS.md](../AGENTS.md) and the [implementation plan](../IMPLEMENTATION_PLAN.md).

### Notable game records

Final league games record cycles, two- and three-out defensive plays, shutouts, no-hitters and perfect-game performances from their recorded events. The fielding team receives each defensive play; its first recorded fielder is credited only when the event includes an identifiable fielding alignment. Whole-game pitching records include the participating pitchers when available and credit an individual only when the starter was the sole pitcher for the entire game. No-hitters and perfect games require at least 27 defensive outs; an actually played automatic-runner half prevents a perfect game. Forfeits do not receive achievements.

`notable_game_tracking` marks games processed by this tracker and whether all pitch events included fielding alignments. `notable_plays` is retained after detailed game events are pruned. Tracking begins with games finalized after this feature; older games without a tracking row have unknown coverage, not necessarily zero achievements. Combined pitching performances remain one team record and do not award an individual milestone to every pitcher. The current play resolver does not produce triple plays, though the tracker accepts a recorded three-out play.

### Differentiation candidate (slice 7.75 packages 3–5)

The opt-in `differentiation-v1` tuning profile enables player/team form, manager personalities, workload review, and named player hooks in the ordinary league runner. Existing standard profiles keep these runtime effects off until package 6's matched full-season calibration and release pass. The candidate keeps engine 7 and freezes the policy values, switches, projected role profiles, sampled statistics, and seed with each game. Missing fields in older frozen games preserve their prior behavior.

A short read transaction gathers the two clubs' committed history before the opening cards are selected. Postgame review records actual appearances and pitches, projected rest recommendations, modifier progression, and workload injuries with the final result through the SQLite worker transaction. Recommendations are hints to the existing legal lineup policy: later injuries, roster edits, matchup and coverage still decide the next card. Reviews are keyed by fixture and club; regular and postseason games share the club's own season clock, including interleague attribution. A new season begins without the previous season's temporary effects.

Long form lasts 27–108 played innings. Clocks advance by played half innings, including for bench and injured players; skipped halves, pauses and playback speed add no exposure. Opening-window quirks count the player's own appearances. Short pep-talk responses have their own four-inning window and a shared magnitude budget, without replacing sustained form. Modifier and pep-talk state is omitted from spectator snapshots. Player quirks appear as badges beneath the scouting report; everyone has the implicit cosmetic Love for the Game badge. Manager profiles show their personalities. Spitball enthusiast remains disabled pending the deferred offseason work.

Knuckleballs have a distinct pitch kind, slower velocity, contact adjustment, and supported pitch trace. KB Specialist uses a primary knuckleball and fastball; Flamethrower changes individual pitch usage. Full TWP projects both roles before card selection and uses the same frozen secondary-role penalty in manager grading and live batting. A trained active fielder can move to the mound at a legal change point when the club can cover the vacated position.

For a small CLI smoke run:

```sh
npm run dev:calibrate -- --short --seed 775 --rules dh --profile differentiation-v1
```

Use `--no-modifiers` and `--no-quirks` independently; quirks-off bypasses manager and player hooks. `--no-quirk-ratings` also disables generation effects for a true control roster. Without that last flag, runtime-off preserves the stored quirk-derived ratings. Each JSON report identifies all three switches. These controls and deterministic fixtures verify the implementation; they do not replace package 6's full-season distribution and frequency checks.

### Rare game modifiers

New engine 7 games on `standard-v8` use one independent 10% selection chance. At most one modifier can apply. Pitching duel, slugfest, marathon and lucky pitcher each have weight 1. Lucky batter, windy day and rainy day each have weight 2. The values are in `src/data/simulation/game-modifiers.ts`.

The game input stores the selected type, effect values and target ID before play starts. Restart uses these saved values. Older inputs without a modifier keep their previous behavior. Public snapshots omit the modifier. Named exhibition scenarios do not select a modifier.

Pitching duel increases whiffs, command and pitches in the zone, and reduces hit weights. Slugfest increases contact and hit weights. Marathon increases contact and hit weights for the trailing offense and reduces whiffs, command and pitches in the zone for the leading defense. Marathon has no effect when the score is tied. The effect follows score changes.

Lucky batter selects one player from the opening batting orders. Their physical contact chance is multiplied by four, up to 100%. Contact can still produce a foul or an out. Lucky pitcher selects one opening pitcher. Their whiff chance on a swing is multiplied by four, up to 100%. Targets do not transfer to substitutes. These effects do not change called pitches or hit-by-pitch checks.

Windy day increases airborne carry by 15%. Rainy day reduces it by 15%. Carry applies before the fielding race. Ground balls keep their normal distance. Home runs still use the existing outcome weights; weather does not add a new fence check. These are initial effect values. Full-season calibration is deferred.

### Field preparation and manager editing

The default warm-up delay is 10 seconds. Admin can set a value from 5 to 60 seconds. The field is visible during warm-up. Fielders, runners and the ball are not shown. The field returns to color one second before play resumes. The server sends the remaining delay for this display change. The display timer does not change pitch timing or random draws.

The field notice shows `Now batting: [name]` for the next batter. It uses the recorded game position. The previous batter's pitch display can remain visible during the break.

The Managers list in management opens `/manage/managers/:id`. Admin can change the name, portrait, age overlay and personalities. Strength values are from zero to one. Careful and Risky cannot be selected together. A revision check prevents a stale save. These edits apply to new game inputs. Games that have started keep their saved inputs.

## Player readiness

Base ratings use the world baseline. League classification does not change saved skills. A private readiness record stores each person's potential, current modifier and previous peak. New game inputs contain copied skills with this modifier. The engine uses these normal profiles. Only recorded participation in a completed game can change readiness. The result, readiness changes and source receipt commit in one writer transaction. Existing frozen games without the readiness policy marker do not change readiness.

## Scrub runtime

Scrub has one replaceable game per world. It has no league, season, permanent club or archive. The world writer queue prepares an advisory lineup one hour before the resolved start instant. A settings change clears the previous plan and prepares the new one immediately if its preparation window has started. The plan stores ordered player IDs and defensive positions; it does not consume a slot or change readiness. At start, the writer rechecks eligibility and freezes current profiles, readiness and tuning in the same transaction as the slot receipt. Eligible announced starters retain their assignments. If a starter is unavailable, the current eligible pool supplies a new deterministic lineup. Reserve changes do not change the announced starters. The game uses ordinary pitching, fielding, scoring and within-game pitch-count fatigue. Shared reserves have game-owned claims. Injuries and persistent fatigue writes are disabled.

A checkpoint saves the cursor and matching snapshot. Recovery replays the frozen inputs to that cursor and verifies the snapshot before play continues. A final checkpoint applies actual-participant readiness and its applied flag in the same transaction. Scrub does not call ordinary result, scouting, workload or career writers. A later signing does not change frozen inputs.

Daily slots use host-local dates. A repeated local time uses its first occurrence. A missing local time uses the first valid instant afterward. Settings changes permit only slots after their saved cutoff. The consumed local date prevents a second game on that date. Restart and world resume process the current game first, then only the latest due slot.
