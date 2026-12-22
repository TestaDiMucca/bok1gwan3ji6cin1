# World statistics

Open **Stats** in the top navigation. The page uses the selected world. Player and Team tabs sit below the title. The filters and smaller Hitting and Pitching sub-tabs sit inside the selected view. The compact pickers keep accessible labels. Qualification help appears after a sustained hover or keyboard focus on the All/Qualified buttons. Table rows show team abbreviations when all teams are selected; a team filter removes that repeated column. Player and Team views have separate Hitting and Pitching column sets. Regular-season and postseason totals remain separate. Scrub and exhibition games do not contribute.

Choose one league. The default is its latest season. The season and team pickers contain only choices for that league; switching leagues resets them to the latest valid season and all teams. League and team filters restrict credited results, not current memberships. A player with several included clubs has one combined row. Positions match recorded appearances and entries. Position selection includes all scoped statistics for a matching player; it is not a position split. Unknown old positions do not use today's roster as a substitute.

**All** includes recorded participants regardless of their roster role. Sorting a rate does not change this selection. **Qualified** uses the displayed discipline. Within each league-season, batting requires `round(3.1 × club games)` plate appearances and pitching requires one inning per club game. A transferred player's denominator is the largest included club game count. Postseason uses its own games. These are application thresholds, not postseason award rules.

## Career view

Choose **Career** in the timeframe picker to combine all recorded seasons. Select **All leagues** or one league. Season and team pickers are disabled, and qualification is not applied. The position and competition filters remain available. Regular season and postseason are separate. One row combines each player's credited clubs; team rows combine the same club across seasons. Rates use combined counts, not the mean of season rates. Compact affiliation cells show team counts and league abbreviations with full names on hover.

The Stats career view uses indexed season summaries and a bounded response cache. Player profiles use the same summaries for batting and pitching. They read recorded games for fielding and historical identity, limited to the player’s summarized team seasons. A missing summary has no career totals until backfill adds it.

## Storage and reads

`GET /api/stats` and `/api/worlds/<id>/stats` accept view, discipline, timeframe, season, phase, league, team, positions, pool, sort, direction, page, and limit. Positions use comma-separated codes. Limits are 25, 50, or 100. Responses include filter metadata, resolved seasons, a revision, a total row count, and one page of rows. A preparing response has no rows until backfill is complete.

Player and team season summaries, position evidence, result receipts, and backfill progress support indexed reads. The writer updates a final result and its summaries in the same transaction. Receipts make retries safe. Existing results backfill in batches of at most 50. Pauses do not prevent statistical backfill. Maintenance drains backfill before it changes saved results.

Summary counts retain both known sums and missing observations. A missing old statistic displays as unavailable, not zero. Rates use unrounded counts and innings use recorded outs. Team games and earned runs come from the team box. Interleague sides belong to their own seasons.

Normal page requests filter, group, rank, and paginate indexed summaries. They do not parse historical box scores. A bounded cache holds up to 20 responses per world and uses database changes and the summary revision for invalidation. The visible page refreshes every 30 seconds. Reset clears affected season summaries; reseed clears old summaries through their season and team foreign keys. Replay-history pruning retains summaries.

Team rosters read player season summaries. Manager pages read manager season summaries. The writer updates these summaries when a game is final. Each completed game has a receipt. The receipt prevents duplicate counts. Older manager results backfill in batches of up to 50. A missing summary shows a dash. During backfill, a summary can contain only part of its history. Reset removes the affected manager summaries and receipts.

League streaks record hitting games, consecutive at-bats reaching base, scoreless pitching outs, and team wins and losses. The writer records them with each final result. Regular-season and postseason streaks are separate. Tracking starts at the saved activation boundary; older results are not backfilled. Reads use schedule order and mark missing or ambiguous evidence as incomplete. Some extra-inning streaks remain incomplete when automatic and inherited runners score across a pitching change.

## Records and team performance

The **Records** tab groups game, season and career leaders by league tier and ecosystem. Choose regular season or postseason to view each scope separately. The writer records eligible results at game final and publishes season records after the championship. The record store uses a stable order to select one leader when values tie. Backfill uses recorded evidence and leaves missing values unavailable.

The team performance view uses season summaries and tracked streaks. It shows division rank, team form and qualified leaders. Farm totals do not expose private player identities.

Request logs and optional spectator-read diagnostics use debug level. Set `LOG_LEVEL=debug` to view them. To log the time for team and manager reads, also set `BASEBALL_TRACE_READS=1`; entries give the read type and elapsed milliseconds.
