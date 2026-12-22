# Simulation engine

The engine simulates baseball games pitch by pitch. It uses player ratings, team lineups, game rules, park conditions, and seeded random decisions to resolve each play. League games, exhibitions, and accelerated simulations use the same simulation modules.

## Game flow

The game tracks the inning, count, outs, runners, score, and active players. For each pitch, the pitcher selects and executes a pitch. The batter responds, and the engine resolves any contact, fielding, and runner movement. Events update the game state and the scorecard.

Pitch selection uses the saved repertoire, count, batter tendencies and handedness to choose a target. Command and fatigue affect the executed location. The batter response uses that location and the previous pitch in the same plate appearance. The spectator zone illustrates movement by pitch type and speed and ends each path at the recorded location. Pitch shapes and target preferences are in the [pitch catalog](../src/shared/models/pitch-types.ts). Add a catalog entry and the matching display labels when introducing a pitch type.

The current profile also uses private pitch quality, completed trips through the order and the threat posed by the next hitter. A pitch-around changes the target and can still result in a swing or walk. Pickoff judgment changes the existing attempt rate. Emergency pitchers retain their individual arsenals for the game, and a reduced-effort instruction changes delivered velocity. See [pitch arsenals and judgment](../.slice-plans/30-pitch-arsenals-and-judgment.md) for the acceptance evidence.

Knuckleball quality varies by pitch with command and specialist strength. Poor pitches are easier to square up. Good pitches increase passed-ball risk, especially for catchers with low handling ratings. The pitch chart illustrates the recorded quality with flutter. Specialists use less effective workload when throwing knuckleballs. Productive specialists can also have a lower age-related retirement chance when recent pitching records support it.

Started games retain their frozen tuning. Older profiles without a pitch selection policy keep their original behavior. The [calibration command](calibration-tool.md) reports pitch counts and outcomes by count, target, location, type, batter traits and sequence.

Umpiring crews make taken-pitch and eligible home-plate calls using the frozen
game policy. The physical reference and the ruling are recorded separately.
Catchers and coaches can use observed calls to influence receiving, swing
preferences and responses to arguments. Scorecards retain the calls and guide
future crew selection. See [umpire audits](../.slice-plans/27-umpires-and-audits.md)
for the scope and acceptance checks.

Managers prepare lineups and rotations and make legal in-game decisions. These can include steals, bunts, pitching changes, pinch hitters, and defensive substitutions. Injuries and ejections can require a replacement. In non-DH games, higher adaptability increases the chance that a manager will pinch hit for a relief pitcher in a close game. A pitcher change can use a double switch when the score difference is below the game's blowout margin and a suitable bench fielder is available. This changes the batting order and fielding assignments together.

Steal resolution compares runner arrival with catcher exchange, throw flight and tag time, measured from pitch reception. A tie is safe. A catcher can hold the throw when the runner has a lead. The batter's side determines the receiving middle infielder. Loose pitches retain priority. On a double steal, the trailing runner advances without a second throw only after the lead runner is safe. Profiles without timed resolution retain their saved steal rules.

On an uncaught third strike, the engine can compare catcher recovery and the throw to first with the batter's arrival. The batter can attempt first when it is empty or there are two outs. A tie is safe. The scorecard records the strikeout even when the batter reaches. The game records the physical failure separately from any wild-pitch or passed-ball charge.

League rules control options such as the designated hitter and automatic runners. The default rules use nine innings, a DH, and a regular-season automatic runner. The default postseason does not use an automatic runner. Generated rosters can have no dedicated DH; the starting card still covers all fielding positions.

## Scoring and statistics

The scorecard derives runs, batting, pitching, and fielding statistics from recorded events. Final games can also record notable plays and performances, including cycles, shutouts, no-hitters, and perfect games.

Manager records count discretionary in-game substitutions as tactical moves. A double switch counts once. Injury, ejection and emergency replacements count as mandatory changes. Position reassignments and DH loss receive no tactical credit.

An individual pitching milestone requires one starter to pitch the complete game. A combined shutout or no-hitter is a team achievement, not an individual one. No-hitters and perfect games require at least 27 defensive outs. A perfect game also requires a win and no opposing batter or runner to reach base. Forfeits do not receive achievements. Older games can have unknown values when their saved data is incomplete.

## Traits

Player traits use normalized ratings from -1 to 1. Zero is average and maps to 5 on the editor's 1–10 scale. The simulation uses each trait only where it affects a baseball decision or outcome.

### Player traits

- Strength helps set generated power and throwing-arm ratings, and informs lineup estimates.
- Speed helps runners take bases and beat throws. It also helps fielders cover ground.
- Reads helps batters make swing decisions, runners get jumps, and fielders react.
- Risk appetite makes runners more likely to attempt steals and take extra bases.
- Composure reduces the effect of cold forms. High composure can also end a cold form after a game.

### Manager traits

Manager traits guide decisions rather than player performance.

- Evaluation changes how much the manager trusts player estimates.
- Tactics affects lineup choices and tactical actions.
- Staff management affects pitching plans.
- Adaptability affects responses to new evidence.
- Leadership affects team talks and recovery.

## Modifiers and quirks

Modifiers and quirks add variation to games without changing the underlying rules. Their availability and effects depend on the frozen game inputs, tuning profile, and enabled switches.

### Game modifiers

A game can select at most one modifier before play starts. The standard policy has a 10% base selection chance. Wildcard can increase that chance. The selected modifier, its effects, and any target are saved with the game.

| Modifier        | Effect                                                                |
| --------------- | --------------------------------------------------------------------- |
| Pitching duel   | Favors pitchers and reduces hits.                                     |
| Slugfest        | Favors contact and hits.                                              |
| Marathon        | Favors the trailing offense; it has no effect while the game is tied. |
| Lucky batter    | Increases contact chance for one starting batter.                     |
| Lucky pitcher   | Increases whiff chance for one starting pitcher.                      |
| Windy day       | Increases airborne carry.                                             |
| Rainy day       | Reduces airborne carry.                                               |
| Blowout         | Reduces pitching effectiveness for one selected team.                 |
| Losing the Ball | Increases fielding misplay and throwing error rates.                  |

### Player modifiers

Temporary modifiers affect a player's decisions or performance for a set number of innings.

| Modifier   | Effect                                                  |
| ---------- | ------------------------------------------------------- |
| Hot        | Improves batting contact and power or pitching command. |
| Cold       | Reduces batting contact and power or pitching command.  |
| Aggressive | Increases swing frequency and runner risk.              |
| Awareness  | Improves player reads.                                  |

Composure can damp or remove cold forms, and leader effects can shorten them. Modifiers do not rewrite a player's saved ratings.

### Team modifiers

Temporary team modifiers apply to players on the club while the modifier is active. The game saves the club form with its frozen inputs.

| Modifier | Effect                                                               |
| -------- | -------------------------------------------------------------------- |
| Hot      | Improves batting contact and power or pitching command for the club. |
| Cold     | Reduces batting contact and power or pitching command for the club.  |

Sources include

- Pregame form draws that use the club's recent batting and pitching performance.
- Club form from the previous game, with remaining innings reduced after play.

See [club analysis](../src/server/baseball/league/analysis/pregame.ts), [form review](../src/simulation/differentiation/review.ts), and [runtime effects](../src/simulation/differentiation/runtime.ts).

### Player quirks

Player quirks can affect generated ratings, game decisions, or postgame outcomes. Hot starter and Late starter are mutually exclusive, as are Clutch and Choker and Born natural and Journeyman.

Player and manager generation choose zero to four quirks. The chances for each count are 9.35%, 32.71%, 32.71%, 18.69%, and 6.54%. The generator selects eligible quirks by weight without replacement and skips conflicts. Super Utility counts toward the total; the bench multiplier increases its selection weight.

| Quirk                | Effect                                                                                                                                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Air mailer           | Increases the chance of a poor defensive throw.                                                                                                                                                                                      |
| Arrogant             | Increases risk-taking when the player performs well.                                                                                                                                                                                 |
| Born natural         | Raises generated ratings by 10–20%. A player with below-average composure on a losing team has up to a 20% chance to receive a two-times cold form for 18 innings.                                                                   |
| Bullet               | Raises speed and contact, lowers power, and improves fielding range through speed.                                                                                                                                                   |
| Choker               | Reduces performance with runners in scoring position.                                                                                                                                                                                |
| Clutch               | Improves performance with runners in scoring position.                                                                                                                                                                               |
| Defensive specialist | Favors fielding over hitting in generated players.                                                                                                                                                                                   |
| Desperate            | Increases risk-taking when the player performs poorly.                                                                                                                                                                               |
| Diligence            | Speeds adaptation to higher tiers and slows adaptation to lower tiers.                                                                                                                                                               |
| Distracted           | Plays worse when a favorite civic figure visits the game city. Affinity scales the effect.                                                                                                                                           |
| Downer               | Can end each teammate's personal hot streak after a game. Target composure reduces the chance.                                                                                                                                       |
| Experimental         | Has up to a 20% chance to prompt an untrained position change in Earth or Moon leagues, with a teammate covering the vacated position. In Sun leagues, has up to a 10% chance to grant a two-times hot or cold form for 3–6 innings. |
| Finesse              | Favors contact and bunting; pitchers throw slower and induce weaker contact.                                                                                                                                                         |
| Flamethrower         | Favors fastballs and increases generated pitcher velocity.                                                                                                                                                                           |
| Flaunter             | Plays better when a favorite civic figure visits the game city. Affinity scales the effect.                                                                                                                                          |
| Full TWP             | Gives the player a secondary pitching or batting role.                                                                                                                                                                               |
| Go big               | Hitters swing for power and miss more often.                                                                                                                                                                                         |
| Helpless flailing    | Reduces contact when a pitcher bats.                                                                                                                                                                                                 |
| Homesick             | Improves form when the player is on the home team.                                                                                                                                                                                   |
| Hot starter          | Improves performance early in the season.                                                                                                                                                                                            |
| Hothead              | Can cause an ejection after an eligible close called strike or fourth ball.                                                                                                                                                          |
| Inconsistent         | Doubles personal hot and cold effects at full strength. Conflicts with Streaky.                                                                                                                                                      |
| Jealousy             | Can increase aggression when teammates perform better.                                                                                                                                                                               |
| Jitters              | Reduces pitcher command with runners in scoring position. Composure reduces the penalty.                                                                                                                                             |
| Journeyman           | Lowers generated ratings by 20–40%. After a game, has up to a 10% chance to receive a two-times hot form for 18 innings.                                                                                                             |
| KB Specialist        | Favors knuckleballs and gives generated pitchers a knuckleball repertoire.                                                                                                                                                           |
| Lapsing              | Can lose focus while fielding, throwing to a base, or returning on a pickoff.                                                                                                                                                        |
| Late starter         | Reduces performance early in the season.                                                                                                                                                                                             |
| Lazy glove           | Reduces fielding speed and raises errors more than Shaky hands. Conflicts with Bullet, Super utility, and Star glove.                                                                                                                |
| Leader               | Helps teammates recover from cold streaks after games.                                                                                                                                                                               |
| Life of the Party    | Helps teammates recover from slumps after wins, with a risk of postgame injury.                                                                                                                                                      |
| Locker room coach    | Can briefly inspire teammates or improve their awareness.                                                                                                                                                                            |
| Long windup          | Raises steal attempts and success against the pitcher.                                                                                                                                                                               |
| Love for the Game    | Has no gameplay effect.                                                                                                                                                                                                              |
| Loyal                | Favors offers from the previous club in offseason negotiations. Strength increases the preference, so a player may accept less money to stay.                                                                                        |
| Lustful              | Plays worse when opposite-gender civic figures visit the city or teammates have a different gender. Teammates have a smaller effect. Composure reduces the penalty.                                                                  |
| Momentum             | Improves contact after a hit or command after an individual shutout in the player's latest completed appearance.                                                                                                                     |
| Overconfident        | Plays at a cold-streak level after an A grade in the latest completed prior season.                                                                                                                                                  |
| Overexertion         | Improves performance and increases injury risk.                                                                                                                                                                                      |
| Patient              | Reduces swings, especially at pitches outside the strike zone.                                                                                                                                                                       |
| Postseason Hero      | Strengthens performance boosts in the postseason.                                                                                                                                                                                    |
| Prankster            | Can injure a teammate after a game and is less attractive to clubs.                                                                                                                                                                  |
| Resilient            | Has a high chance to clear a personal cold streak or Indifferent after playing.                                                                                                                                                      |
| Shaky hands          | Increases the chance of a fielding error.                                                                                                                                                                                            |
| Shutdown             | Improves pitcher command with runners in scoring position.                                                                                                                                                                           |
| Sloth                | Swings freely and runs slowly on ground balls when the score is not tied. Conflicts with Diligence.                                                                                                                                  |
| Social               | Shared interests, especially rare ones, help end personal cold streaks or start hot streaks after games.                                                                                                                             |
| Star glove           | Improves range and reduces fielding errors by up to half. Read increases the effect.                                                                                                                                                 |
| Streaky              | Makes hot and cold streaks more likely.                                                                                                                                                                                              |
| Super utility        | Allows a batter to cover more defensive positions with a small fielding penalty.                                                                                                                                                     |
| Toxic                | Reduces clubhouse cohesion and makes the player less attractive to clubs.                                                                                                                                                            |
| Video room hermit    | Improves preparation for the starting pitcher but worsens performance against replacements.                                                                                                                                          |
| Volatile             | A player in a personal cold streak or with Indifferent can be ejected after a poor batting or pitching outcome. Composure reduces the chance.                                                                                        |
| Workhorse            | Reduces workload injury risk; generated pitchers have more stamina.                                                                                                                                                                  |

A quirk's strength scales its generated-rating change and postgame chance. A two-times form uses twice the normal form magnitude, subject to the frozen decision-effect cap. The Journeyman and Born natural forms apply after a played game. Born natural requires below-average composure and a losing record. Experimental forms in Sun leagues choose hot or cold at random. A Hothead ejection requires a replacement. Momentum does not count a combined shutout.

Situational effects use the city and prior scouting evidence recorded when the game starts. An active Enforcer manager suppresses player Toxic, Prankster, and Volatile effects. Lustful counts each distinct game teammate once. The city and teammate penalties share a cap.

Doldrums gives each player a separate chance to become Indifferent for nine innings. Diligence prevents this effect. Composure reduces both the chance and the effect, with a minimum resistance based on league tier. Indifferent combines the effects of Sloth and Lazy glove, including any existing quirks. It clears after the game and can be rolled again for the next game.

### Manager quirks

Manager quirks affect decisions such as steals, pitcher hooks, substitutions, and preparation.

| Quirk           | Effect                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------- |
| Careful         | Conserves the bench, reduces steal attempts, and favors intentional walks.                        |
| Hothead         | Can cause a manager ejection after a player ejection.                                             |
| Mediator        | Can prevent a player ejection.                                                                    |
| No filter       | Can prompt a team talk when players are in poor form.                                             |
| Passive         | Makes discretionary lineup and pitching changes less likely.                                      |
| Risky           | Favors steal attempts and aggressive pinch-hitting for relief pitchers.                           |
| Short leash     | Favors earlier pitcher changes and gives more weight to fatigue and command.                      |
| Small baller    | Favors eligible sacrifice bunts and steal attempts.                                               |
| Team-first      | Does not give starters extra time for a shutout, no-hitter, or perfect-game bid.                  |
| Tinker          | Increases matchup-based pinch-hit opportunities.                                                  |
| Well-researched | Uses qualified season performance in lineup and pitcher decisions.                                |
| Wildcard        | Increases the game modifier selection chance by 20% relative.                                     |
| Toxic           | Reduces signed cohesion effects. Generated managers have less Leadership and higher other traits. |
| Uniter          | Improves cohesion effects on the field and dampens negative effects.                              |
| Momentum        | Adds 27 innings of team hot form at W5 or 18 innings of Doldrums at L5.                           |
| Regrouping      | Can clear team cold form before a game. Adaptability raises the chance from 20% to 70%.           |

An ejected manager has no further effect during the game. Mandatory changes and pitcher safety take priority over a starter's record bid. Two Wildcard managers do not stack the increase.

Careful managers prioritize replacing relief pitchers at bat when a legal replacement is available. They conserve bench depth for position-player pinch hits and defensive replacements.

### Park quirks

Park quirks can affect play or revenue.

| Quirk           | Effect                                                                           |
| --------------- | -------------------------------------------------------------------------------- |
| Domed park      | Suppresses weather modifiers without another selection.                          |
| Event venue     | Increases automatic revenue potential for eligible Sun-tier parks.               |
| Lumpy grass     | Increases ground-ball handling misplays.                                         |
| Passionate fans | Can help the home offense.                                                       |
| Triples alley   | Reduces outfield range on deep balls near center field and can increase triples. |

## Simulation compatibility

Each league game stores its fixture, seed, rules, engine, scorer, and tuning. Its roster and relevant park, manager, and player inputs are frozen before play. A restart replays those inputs to the saved cursor and checks the matching snapshot. Presentation speed does not change the simulation's random stream.

Single exhibitions use two available world teams and freeze their current rosters and managers. The setup selects two teams at random and lets a viewer change the teams, regulation innings, designated hitter, and game modifier. A selected weather modifier also applies at a domed park. Exhibitions use standard extra innings and keep all results and effects in memory. If fewer than two teams can play under the same rules, the exhibition uses the demo fixture.

The lineup preview and start use the same matchup-based lineup decisions. Each game receives a new simulation seed.

A season records its baseline profile. Compatible tuning updates can apply when a new game freezes; they do not change a game already in progress. Older frozen games retain their saved behavior.

The current profile records modeled ball motion and enables coordinated catch, retouch, appeal, and selected interference rulings. Games frozen with older profiles retain their original resolution and playback paths.

For changes to the engine:

- Put compatible probability and behavior changes in a named tuning profile. Keep missing options on their existing paths and use separate keys for new random decisions.
- Use a scorer revision for changes to saved stat credit.
- Use an engine revision for incompatible game-state, event-order, or replay changes.
- Keep playback timing and animation separate from simulation decisions.

## Running games and test worlds

The [first setup](../README.md#first-setup) includes instructions to create short preset leagues. `npm run setup:league` without `--short` creates full Continental and Coastal preset seasons. Use `--league continental` or `--league coastal` to select one preset and `--seed 1234` for repeatable generation.

SQLite uses `.baseball-data/world.sqlite` by default. Use the same `BASEBALL_DATA_DIR` for setup, the server, and simulation commands when working with a separate world. Stop the server for that directory before reseeding. Reseeding backs up the database and asks for confirmation.

```sh
BASEBALL_DATA_DIR=.baseball-data/dev npm run dev:reseed -- --short --league continental --seed 1234
BASEBALL_DATA_DIR=.baseball-data/dev npm run dev:simulate -- --league continental --through-slate 3
BASEBALL_DATA_DIR=.baseball-data/dev npm run dev:simulate -- --league continental --complete-season
```

Leagues support constant, monthly, and real-time schedules. For dated catch-up, use `--through-now` to complete games whose scheduled start has passed. Exhibitions, tournaments, and scenarios do not require league setup. See [world management](management.md) for playback and maintenance controls.

League games resume from the last saved pitch. Each league retains detailed play-by-play for its latest 25 completed games. Older games keep their results and box scores.

## Pacing and calibration

The server defaults to a 2-second league pitch delay, a 30-second round break, and a 1.5-second exhibition pitch delay. These can be set with `LEAGUE_PITCH_MS`, `LEAGUE_SLATE_PAUSE_MS`, and `EXHIBITION_PITCH_MS`, respectively. Saved world and league settings can override the host defaults.

Use the [calibration command](calibration-tool.md) to compare profiles with repeatable seeds and DH or non-DH rules. Compare changes with matched fixtures and seeds, then check fresh seeds. Use the 2025 MLB regular season as the main reference and 2019 as context for play before the universal DH. Follow the quirk-free baseline requirement in [simulation guidance](../src/simulation/AGENTS.md). The [differentiation calibration record](differentiation-calibration.md) describes a historical comparison; its quirk-enabled runs are not a baseline for real statistics.
