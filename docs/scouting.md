# Scouting reports

Scouting reports compare accumulated contribution in one league and one regular season. They do not change game outcomes. Playoffs, exhibitions and forfeits without statistics do not contribute. A player keeps one identity across clubs. Interleague games credit each side to its own season.

Constant leagues refresh after each 30 games that count statistics and after the final regular-season game. Scheduled leagues refresh after all regular-season games on a scheduled date have final results. The date uses the season calendar time zone. A game that ends after midnight keeps its scheduled date. All slates on the date must finish. A forfeit completes a scheduled game even when it has no statistics. There is no midnight timer and no review on an off day.

The SQLite writer runs the review after the result write in the same transaction. A saved period marker prevents duplicate work after a retry or restart. Catch-up uses the same path. The report contains all committed statistics in that season at review time. A delayed game can cause another review without discarding newer statistics.

## Performance estimates

The authored values are in `src/data/scouting/valuation.ts`. Model `simplified-war-v1` uses 10 runs per win. These are fixed game estimates. They are not an official MLB WAR model.

Batting runs use these event weights: single 0.47, double 0.78, triple 1.09, home run 1.40, walk and hit batter 0.33, other plate appearance -0.27, stolen base 0.20 and caught stealing -0.40. Subtract the league run rate per plate appearance times the player's plate appearances. Add 20 replacement runs per 600 plate appearances, then divide by 10.

Pitching uses `N = 13 * home runs allowed + 3 * (walks + hit batters) - 2 * strikeouts`. Innings are recorded outs divided by three. Runs above average are `((league N / league innings) * player innings - player N) / 9`. Add 20 replacement runs per 180 innings, then divide by 10. A pitching appearance with no outs can still have a negative contribution. Earned runs do not add another pitching credit.

Fielding estimates errors against peers at the same position. Chances are putouts plus assists plus errors. Each position contributes `0.75 * (league error rate * chances - errors) * chances / (chances + 100)` runs. Sum the positions and divide by 10. Fielding has no replacement bonus. This estimate does not measure range, framing or positional difficulty.

Total WAR is batting plus fielding plus pitching WAR. A two-way player receives replacement credit for actual batting and pitching work. There is no extra bonus for the role or the total.

## Qualification and display

Batting requires 20 plate appearances. Pitching requires nine outs. Fielding requires 54 defensive outs and three recorded chances. Total requires one qualified discipline and complete inputs for every discipline in which the player participated. Missing data is not a recorded zero.

Each category requires five qualified players in the same league and season. Percentiles rank accumulated value. Ties share the middle rank. Equal values throughout a group give everyone the 50th percentile. Grades use the unrounded percentile: A at 90, B at 70, C at 30, D at 10, and F below 10. Displayed percentiles are whole numbers. Reports show a data status until a category can be ranked.

The player pages show four percentiles and grades beside the trait chart. They show the update time. Unsigned players show **Not scouted** because they have no current league for comparison. Reports remain fixed during playoffs. A new season starts without the previous report. Historical season views use the report saved for that season. The migration removes old grades based only on traits. The next review creates the new reports.

## Private estimates

WAR, worth and potential stay in server records. Public and management player responses receive only the public report.

Worth is `round(100 * max(0, total WAR))` when total can be ranked. Signed WAR remains available privately. Worth has no currency unit and does not set a salary.

Potential is a heuristic from zero to 100. Its base is 50 plus 50 times the mean of strength, speed, reads and composure. Missing traits are neutral. Risk appetite has no effect. Authored positive and negative quirk weights add at most 10 points in either direction. Stored traits take precedence over temporary game projections. Stored traits can include permanent generation effects. This heuristic does not predict growth or change free agency.

Full-season calibration is deferred.
