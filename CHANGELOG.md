# Changelog

## Unreleased

### 2026-12-19

- Added optional player portraits to the field view, with position labels and batting-side placement. Fielders also show supporting movement on batted balls.
- Added ordinary-season position development for eligible demoted or low-grade batters. Team cohesion now uses shared interests and selected quirks, with a bounded effect on cold-form recovery and a front-office preference for fit.
- Refined catcher throw races, manager decisions, player and manager form, and the player quirk catalog.
- Added civic figures, regional rail maps, local businesses and sponsorships. City pages show deterministic streets, lighting, events and club attendance estimates. Ticket receipts enter the club finance records.
- Expanded portrait artwork and editors for civic figures and players. Added regional map management tools.
- Extended world administration, worker-backed management operations, player and manager editing, and save maintenance controls.

### 2026-12-17

- Added offseason and eligible in-season trades that move player contracts and guarantees. Clubs check roster legality and budgets before settlement.
- Added league awards, championship rings, division pennants and award history. Optional All-Star games select players and managers at midseason and remain outside season statistics.
- Expanded team performance, player and team statistics, streaks, headlines and league dashboards.
- Added unsigned-player and in-season roster repairs, prospect regeneration, and additional front-office and cohesion inputs to roster decisions.
- Added calibration tools and observations during league playback to compare simulation outcomes.

### 2026-12-15

- Expanded pitch selection and placement using count, batter tendencies, handedness and recent pitches in the plate appearance. Added varied generated pitch repertoires.
- Added configurable Moon league rules and exposed pitch details and league settings in the interface.
- Updated club-style player valuation for offseason decisions.

### 2026-12-14

- Added affiliated farms, daily farm games and legal organization assignments. Clubs can promote and demote their own players.
- Added front-office policies, contract repair and expiry, shared offseason market decisions, public transaction summaries and a disposable offseason simulator.
- Expanded player quirks and lineup decisions, including seeded position changes and postgame form events.
- Added romanized name pools, directory filters and organization assignments. Added player and team ability reroll controls.
- Added constant-play rest windows and ordinary-league progress and activity views.

### 2026-12-12

- Added world-backed exhibition tournaments with matchup selection and previews.
- Expanded league reporting with game logs, streaks, schedule progress, strategy, career and team statistics.

### 2026-12-11

- Added ballpark effects and temporary momentum to gameplay. Added park management and season funding services.
- Expanded league and park views to show the new records and management controls.

### 2026-12-10

- Expanded simulation rules, scheduling and shared game models.
- Added manager assignments and decision policies, player readiness, scouting and offseason contract and market services.
- Expanded league, player and management views. Added portrait, logo and map assets.
- Added a focused check launcher and documentation for simulation, artwork and statistics.

### 2026-12-08

- Added independent worlds with shared account ownership, world-scoped data and management controls.
- Expanded game rules, scoring, manager decisions, scouting and readiness. Added daily Scrub play for unsigned players.
- Added portrait face, eye, hair and facial-hair variants. Passed balls now appear in pitching notes when recorded.

### 2026-12-07

- Added world editing, roster simulation and club branding with layered player portraits and default artwork.

### 2026-12-06

- Added generated season names and abbreviations. Scouting reports show numeric ratings, and career and league stat tables use team abbreviations.
- Added player bios, five-trait scouting reports, and admin regeneration for profiles with neutral or missing traits. Game notes now show pitches and strikes by pitcher.
- Enabled compatible simulation updates as the next game starts in an existing Engine 7 season. New games record game-counted injuries and choose starting lineups for rest, matchups, and batting order.
- Added a bulk draft editor for league-specific unsigned players.
- Added emergency defensive assignments, position-player pitching, and forfeits to new seasons. The emergency lineup exhibition demonstrates a position player taking the mound in extras.
- Added public player career tables for batting, pitching, and fielding by position and season.

- Limited field backups by available travel time and showed shallow hits rolling to the pickup. Added strike-zone motion, substitution toasts, and player links in league box scores.
- Added instant rounds for constant-play leagues, second-based admin delays, and an optional backup skip for season resets.
- Refined fielding and backup assignments in the latest engine, slowed field animations, and omitted empty box score notes.
- Added admin pacing settings and backed-up controls for resetting current seasons and reseeding leagues.
- New seasons track injured-list eligibility, pitching changes, and tactical substitutions. The game view and saved box scores identify each substitute and pitcher appearance.
- Grouped management forms and lists, added drill-down breadcrumbs, and added an unsigned-player directory with default backfill.
- Added one-click placement for cities and documented the replacement SVG map contract.
- Added named season filters and club statistics, moved the league bracket into Schedule, and renamed constant-play slates to rounds in the interface.

- Added commissioner and admin sign-in, account management, and recent activity. Spectators can browse without an account.
- Added the world map and editors for cities, weighted name pools, leagues, clubs, and rosters.
- Added calendar previews, standalone and paired season publication, and public season history. New non-DH games use the starting pitcher as the ninth batter.
- Moved league tabs and management pages to in-page navigation with browser history and unsaved-change prompts.

- Added SQLite league setup with ten fictional clubs, reusable seeded generation, distinct player profiles, and five-starter rotations.
- Added a league home, division and roster pages, and balanced regular-season schedules with full and short presets.
- Expanded clubs to 25 players with an automatic save upgrade, added schedule pages and five-game team previews, and made the league header consistent across tabs.

- Added live league game viewers and compact schedule scores, with restart-safe slate breaks and SQLite checkpoints written in background batches.
- Shortened new development seasons to six games per club and added a standalone postseason format for the bracket runner.
- Added inning-by-inning score previews on league schedule cards, preserved SQLite worker error details, and upgraded early slate-runner saves.
- Made game-card headers open the game, replaced compact scores in place, and highlighted live games and slates. Moved rules to the league overview.
- Added regular-season standings, club records and results, player stat lines, and league leaders. The latest 25 completed games keep play-by-play, and older games keep final box scores.
- Grouped slates into Past, Current, and Upcoming and split player leaders into batting and pitching tabs. Added top-ten tables, cutoff tie counts, and AVG, OPS, and WHIP.
- Added hidden pitcher pace, runner-on-base pace, and batter setup timing. Expanded game box scores with extra-base hits, total bases, home runs allowed, and pitching notes.
- Sorted standings by games behind from completed regular-season results. Added locale-matched player name generation, surname-only notes, and consistent game breadcrumbs.
- Added persistent playoff qualification, series, and champions for both league presets. Added a shared bracket and a manually started in-memory exhibition tournament.
- Opened one world to multiple independent leagues, with a twelve-club Coastal preset and a league switcher for spectators.
- Added ordered runner and fielding events, ground-ball double plays, variable advancement, cutoff throws, off-ball coverage, and named exhibition scenarios. New seasons use the versioned simulation.
- Added real-time and monthly calendars and a 360-game interleague pairing with shared game URLs, league-scoped standings, and retention across both leagues.
- Added four seeded player traits and modest matchup effects for fielding range, physical misplays, pitch command, and baserunning.
- Added steals, caught stealing, hit by pitch, sacrifices, and fielding errors to new seasons and the main exhibition. Preserved version 1 and 2 checkpoint replay.
- Added OBP, GIDP, team RISP and LOB, earned runs, and ERA to box scores and season statistics.
- Added development commands to back up and reseed a world, fast-forward a constant season, and catch up a dated schedule.

## 2026-12-06 · 0.1.0

- Set up the TypeScript, Fastify, React, and Vite application with lint, complexity, and test checks.
- Added the fixed test exhibition with preset lineups and a spectator-controlled start held in server memory.
- Added a seeded pitch-by-pitch game, final box score, and expandable play and pitch log.
- Made dev API logs human-readable and set the default log level to warnings and errors.
- Grouped source files by responsibility and added shared import aliases for development, testing, and the built server.
- Paced exhibitions on the server and added cursor-based reconnects, a live score, and an animated SVG field with a reduced-motion setting.
- Added launch-angle-based contact types and ground-ball percentage, an angled field with fielding cues, and a numbered strike-zone view. Dev startup prints the exhibition URL and uses colored process labels.
- Lowered and tapered the strike-zone pitch traces, mirrored pitch movement by throwing hand, and aligned the field ball using SVG coordinates.
- Added catcher receptions, defensive throws and forces at second, outfield returns, and animated runners with name tooltips. Styled the dev help and linked the exhibition URL in supported terminals.
- Increased the pacing contrast between pitches, batters, and half innings.
- Stabilized the live field and strike-zone layout, added a persistent batted-ball result card and a compact scorebug, and added standard R/H/E line scores.
- Added live team box-score tabs that follow the batting side, consistent TOP/BOT play labels, and a centered reconnect overlay.
- Aligned the scorebug diamonds and field runners, and centralized English UI copy and style tokens. Separated the simulation’s ground-ball decision from rule resolution and scoring credits.
- Added batter contact and power and pitcher whiff and ground-ball ratings. Cleared stranded runners at the third out and named fielders in recent outs.
