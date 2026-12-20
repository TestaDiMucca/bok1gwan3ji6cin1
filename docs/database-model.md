# Database model

The installation catalog stores worlds, accounts, sessions and editor grants. Each world has a separate SQLite database, writer queue and game history. There are no cross-world database joins. The diagrams show the main current relationships, not every column or table. An arrow names a logical relationship; it does not by itself assert a database foreign key or a one-to-one cardinality.

## League, roster and game

```mermaid
flowchart TD
  World["Installation catalog: worlds"] -->|opens| DB["World database"]
  Accounts["accounts and sessions"] -->|world_editors grants| World
  DB --> League["leagues"]
  League --> Division["divisions"]
  Division --> Team["teams"]
  League --> Season["seasons: rules, engine, profile"]
  Season --> SD["season_divisions"]
  SD --> SC["season_clubs"]
  SC -->|team identity| Team
  Team -->|playing assignment| Membership["player_memberships"]
  Player["players: identity and profile"] --> Membership
  Team -->|parent and farm| Farm["club_farm_links"]
  Farm --> Team
  Season --> Game["scheduled_games"]
  Game -->|home and away| Team
  Game -. "away_season_id for shared game" .-> Season
  Game --> Run["league_game_runs: frozen inputs and checkpoint"]
  Run --> Events["league_game_events: ordered detail"]
  Run --> Result["league_game_results: final box"]
  Season --> Playoffs["season_playoffs: seeds and champion"]
```

`player_memberships` records playing assignments. `player_contracts.team_id` records the employer. An organization can assign an employee to an eligible farm without changing the employer. A shared interleague fixture has one game record and can belong to two season schedules. `season_divisions` and `season_clubs` preserve published season context. The `club_roster` and `season_schedule` views expose current assignments and season-scoped fixtures.

## Employment and market

```mermaid
flowchart TD
  Player["players"] --> Contract["player_contracts"]
  Employer["teams: employer"] --> Contract
  Employer --> Budget["club_budgets"]
  Budget --> Alloc["club_season_allocations"]
  Contract --> Credits["contract_season_credits"]
  Contract --> Units["contract_season_units and unit credits"]
  Contract --> Obligations["released and transfer salary obligations"]
  Season["seasons"] --> Window["offseason_windows"]
  Tick["offseason_ticks"] --> TickWindow["offseason_tick_windows"]
  Window --> TickWindow
  Tick --> TickClub["offseason_tick_clubs: roster and policy snapshot"]
  Tick --> TickPlayer["offseason_tick_players: pool snapshot"]
  Tick --> Proposal["offseason_proposals"]
  TickClub -. "club decision inputs" .-> Proposal
  TickPlayer -. "player decision inputs" .-> Proposal
  Proposal -. "operation ID" .-> Offer["offseason_offers"]
  Offer -. "operation key" .-> Snapshot["offseason_player_snapshots"]
  Offer -. "accepted offer" .-> Contract
  Contract --> Transaction["offseason_transactions"]
  Trade["club_trades"] --> Legs["trade_legs and roster moves"]
  Legs --> Player
  Contract --> Segments["trade_contract_segments"]
  Trade -. "trade key" .-> Segments
  Trade --> Designation["player_designations"]
  Season --> Unavailable["trade_round_unavailable"]
  Employer --> Unavailable
```

The budget and contract ledger owns guarantees and employer-season credits. Contract units and credit aliases preserve a guarantee across trades and different club clocks. A market tick freezes inputs for a decision and settlement; an offer snapshot also supports its operation. Trade legs record the players and destinations. These facts have different owners and lifetimes even when they describe the same person.

## History, statistics and awards

```mermaid
flowchart TD
  Events["game events and frozen inputs"] --> Result["final box score"]
  Result --> Receipts["stats receipts"]
  Receipts --> PlayerTotals["stats_player_totals"]
  Receipts --> TeamTotals["stats_team_totals"]
  Receipts --> Positions["stats_positions"]
  Result --> Streak["streak observations and game metrics"]
  Events --> Streak
  PlayerTotals --> StatsViews["statistics and career reads"]
  TeamTotals --> StatsViews
  Result -. "game-level history" .-> StatsViews
  Result --> Scouting["scouting_evaluations and refresh receipts"]
  Season["seasons and champion"] --> AwardRun["award_runs"]
  Scouting -. "season evidence" .-> AwardRun
  Result -. "series evidence" .-> AwardRun
  AwardRun --> Awards["season_awards"]
  Awards --> Modifier["award_modifiers and game receipts"]
  Awards -. "milestone" .-> News["headlines and headline_milestones"]
```

Stats totals are persisted read projections with per-game receipts. Keep the final box and facts that cannot be reconstructed after event pruning. Scouting evaluations store public and private projections for a season. Award rows are durable; headlines have a separate expiration policy. Farm games use the same simulation and scoring paths, with their own visibility and compact retention rules.

The final-game transaction can enqueue a scouting job with frozen inputs and game IDs. The world worker evaluates the job after commit, then saves the reports and refresh receipt and removes the job in one transaction. Failed jobs retain their inputs and retry time across restart. Jobs run in season order. Reset removes jobs for the selected seasons and jobs that reference their shared games. Season deletion also removes its jobs through the foreign key. The migration adds the job and trade availability tables to existing worlds.

Trade availability rows record clubs that cannot participate again in a season's trade round. The round retains the completed trade evidence. Reset clears the season's availability rows, and deleting the season or club removes its rows through the foreign keys.

Frozen game inputs, historical season assignments, settled financial records and operation receipts preserve different historical or retry facts. Do not replace them with current player or team data. Review repeated payloads against their actual consumers and retention requirements before compacting them. See [statistics](statistics.md) and [simulation](simulation.md) for the related read and replay contracts.

## Maintenance and recovery

A current-season reset removes scouting evaluations and refresh receipts for the selected seasons. Older seasons retain both. Recover reports deleted by an earlier reset from a suitable backup. A new valuation cannot reproduce the original report.

Market cleanup is available to world admins at `/api/manage/admin/market-retention`. The GET request reports eligible rows and estimated logical bytes. The POST request requires `{"confirmation":"COMPACT"}` and creates a backup before each batch. Each batch checks eligibility again in the world writer. A completed tick must be inactive and have no unfinished captured window, pending proposal or live offer. Cleanup removes the club input payload and keeps the club row, candidates, cursor, decisions and operation keys. The simulator reads the retained fields. A batch removes at most 128 payloads. Logical byte savings do not guarantee a smaller SQLite file. The application does not run `VACUUM` during cleanup.

Completed offer snapshots can be compacted once their operation receipt exists and no associated tick or proposal can settle again. Completed trade snapshots can be compacted once the trade round exists. Compacted snapshots retain identities, revisions, affinity, readiness, evidence and award effects. Active, unknown and unmatched legacy snapshots remain intact. A compacted snapshot cannot be used to restart a settlement.

Club closure records retain the reason and time. For a retained club, the finance tables own the ledger. For a deleted draft club, the closure record owns the final ledger. Older full archives remain available when a later deletion adds a final ledger. World admins can read the audit at `/api/manage/closures/finance/:id`. The response is private and must not be cached. A current-season reset preserves closure records. A world reseed clears them.

Career and world-player detail reads use one SQLite read snapshot. Batting and pitching summaries use season totals. Fielding and historical identity still need game detail. While statistics backfill is pending, career reads add only counted games without a statistics receipt, using the same participation and credit rules as the rollup. A receipt with a missing total remains unavailable. The game log uses the same unreceipted-game boundary. Ordinary and farm stints retain their totals when game detail is unavailable.

Run `npm run measure:maintenance` with Node 24 to measure market cleanup on a disposable fixture. The report includes row counts, logical payload bytes, a query plan and elapsed times. Batch time includes lock acquisition and commit. Backup time and file size are reported separately.
