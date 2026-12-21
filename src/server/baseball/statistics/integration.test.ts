import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { readTeam } from '#server/baseball/league/repository';
import { readPlayerStats } from '#server/baseball/league/stats/stats-repository';
import { createLeaderboardReader } from '#server/baseball/league/stats/leaderboard-reader';
import { initializeLeague } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { resetCurrentSeasons, reseedLeagues } from '#server/application/management/world/world-maintenance';
import { pruneHistory } from '#server/baseball/league/history/history-retention';
import { backfill } from './summaries/rollup.ts';
import { rollupFielding } from './summaries/fielding.ts';
import { fieldingOpportunitiesSchema } from '#server/infrastructure/storage/schema/fielding-opportunities-schema';
import { backfillSituational } from './situational-backfill.ts';
import { createStatsReader } from './reader.ts';
import { parseStatsQuery } from './query.ts';

it('commits summaries with accelerated finals, retains them through pruning, and clears reset/reseed totals', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-stat-rollups-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 81, preset: 'short' });
    const run = () =>
      fastForwardLeague(db, join(directory, 'world.sqlite'), {
        leagueId: 'continental',
        limit: { kind: 'through-slate', slate: 1 },
        signal: new AbortController().signal,
        slatePauseMs: 0,
      });
    expect(await run()).toBe(5);
    expect(db.prepare('SELECT count(*) AS n FROM stats_receipts').get()?.n).toBe(5);
    expect(db.prepare('SELECT count(*) AS n FROM stats_fielding_receipts').get()?.n).toBe(5);
    const fieldOuts = db
      .prepare(
        "SELECT sum(json_extract(counts,'$.fieldOuts')) AS n FROM stats_fielding_totals WHERE player_id='' AND position='ALL'",
      )
      .get()?.n;
    const pitchingOuts = db
      .prepare(
        "SELECT sum(json_extract(box_score,'$.away.pitching.outs')+json_extract(box_score,'$.home.pitching.outs')) AS n FROM league_game_results",
      )
      .get()?.n;
    expect(fieldOuts).toBe(pitchingOuts);
    const game = String(
      db.prepare('SELECT game_id FROM stats_fielding_receipts LIMIT 1').get()!.game_id,
    );
    expect(inTransaction(db, () => rollupFielding(db, game))).toBe(false);
    expect(db.prepare('SELECT count(*) AS n FROM stats_situational_receipts').get()?.n).toBe(5);
    expect(
      db
        .prepare(
          "SELECT count(*) AS n FROM stats_player_totals WHERE json_type(batting,'$.lob') IS NOT NULL",
        )
        .get()?.n,
    ).toBeGreaterThan(0);
    expect(db.prepare('SELECT count(*) AS n FROM manager_stats_receipts').get()?.n).toBe(5);
    expect(db.prepare('SELECT sum(games) AS n FROM manager_stats').get()?.n).toBe(10);
    expect(db.prepare('SELECT sum(games) AS n FROM stats_team_totals').get()?.n).toBe(10);
    const team = readTeam(db, 'north-1', 'continental')!;
    const legacy = new Map(readPlayerStats(db, 'continental-1').map((entry) => [entry.id, entry]));
    for (const player of [...team.lineup, ...team.bench]) {
      if (!player.seasonStats) continue;
      const { pinchHits, ...batting } = player.seasonStats;
      expect(batting).toEqual(legacy.get(player.id)?.batting);
      expect(pinchHits).toBeGreaterThanOrEqual(0);
    }
    for (const player of [...team.rotation, ...team.bullpen]) {
      if (!player.seasonStats) continue;
      expect(player.seasonStats).toEqual(legacy.get(player.id)?.pitching);
    }
    backfill(db);
    const leaders = createLeaderboardReader(db)('continental-1');
    expect(leaders.ready).toBe(true);
    expect(leaders.players.length).toBeGreaterThan(0);
    for (const player of leaders.players) {
      const recorded = legacy.get(player.id);
      expect(recorded).toBeDefined();
      if (player.batting?.games) {
        expect(player.batting).toMatchObject({
          atBats: recorded!.batting!.atBats,
          hits: recorded!.batting!.hits,
          homeRuns: recorded!.batting!.homeRuns,
          plateAppearances: recorded!.batting!.plateAppearances,
        });
      }
      if (player.pitching?.outs) {
        expect(player.pitching).toMatchObject({
          outs: recorded!.pitching!.outs,
          hits: recorded!.pitching!.hits,
          walks: recorded!.pitching!.walks,
          earnedRuns: recorded!.pitching!.earnedRuns,
        });
      }
    }
    const beforeReplay = db
      .prepare(
        'SELECT season_id,team_id,player_id,batting,pitching FROM stats_player_totals ORDER BY season_id,team_id,player_id',
      )
      .all()
      .map((row) => ({
        ...row,
        batting: JSON.parse(String(row.batting)),
        pitching: JSON.parse(String(row.pitching)),
      }));
    db.exec(
      "DELETE FROM stats_situational_receipts; UPDATE stats_player_totals SET batting=json_remove(batting,'$.lob','$.rispHits','$.rispAb','$.ph'),pitching=json_remove(pitching,'$.gf'); UPDATE stats_team_totals SET batting=json_remove(batting,'$.lob','$.rispHits','$.rispAb','$.ph'),pitching=json_remove(pitching,'$.gf')",
    );
    const signal = new AbortController().signal;
    while (await backfillSituational(db, undefined, signal)) {
      expect(signal.aborted).toBe(false);
    }
    expect(
      db
        .prepare(
          'SELECT season_id,team_id,player_id,batting,pitching FROM stats_player_totals ORDER BY season_id,team_id,player_id',
        )
        .all()
        .map((row) => ({
          ...row,
          batting: JSON.parse(String(row.batting)),
          pitching: JSON.parse(String(row.pitching)),
        })),
    ).toEqual(beforeReplay);
    const read = createStatsReader(db);
    const before = read(parseStatsQuery({ view: 'teams' }));
    expect(before.total).toBe(10);
    const scored = Number(
      db
        .prepare(
          "SELECT sum(json_extract(box_score,'$.away.runs')+json_extract(box_score,'$.home.runs')) AS n FROM league_game_results",
        )
        .get()?.n,
    );
    expect(before.rows.reduce((sum, row) => sum + (row.values.r ?? 0), 0)).toBe(scored);
    const workingPlans = db
      .prepare(
        'SELECT season_id,team_id,plan FROM manager_working_plans ORDER BY season_id,team_id',
      )
      .all();
    const strategyReceipts = db
      .prepare('SELECT game_id,team_id FROM manager_strategy_receipts ORDER BY game_id,team_id')
      .all();
    expect(workingPlans.length).toBeGreaterThan(0);
    expect(strategyReceipts.length).toBeGreaterThan(0);
    inTransaction(db, () => pruneHistory(db, 0));
    expect(db.prepare('SELECT min(detail_retained) AS n FROM league_game_results').get()?.n).toBe(
      0,
    );
    expect(
      db
        .prepare(
          'SELECT season_id,team_id,plan FROM manager_working_plans ORDER BY season_id,team_id',
        )
        .all(),
    ).toEqual(workingPlans);
    expect(
      db
        .prepare('SELECT game_id,team_id FROM manager_strategy_receipts ORDER BY game_id,team_id')
        .all(),
    ).toEqual(strategyReceipts);
    expect(read(parseStatsQuery({ view: 'teams' }))).toEqual(before);
    resetCurrentSeasons(db, 1000);
    expect(db.prepare('SELECT count(*) AS n FROM stats_fielding_totals').get()?.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM stats_receipts').get()?.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM manager_stats_receipts').get()?.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM manager_working_plans').get()?.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM manager_strategy_receipts').get()?.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM stats_situational_receipts').get()?.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM manager_stats').get()?.n).toBe(0);
    expect(read(parseStatsQuery({})).total).toBe(0);
    db.prepare(
      "UPDATE seasons SET tuning_profile='standard-v24' WHERE league_id='continental'",
    ).run();
    expect(await run()).toBe(5);
    expect(read(parseStatsQuery({})).total).toBeGreaterThan(0);
    expect(
      db.prepare('SELECT count(*) AS n FROM stats_fielding_opportunities').get()?.n,
    ).toBeGreaterThan(0);
    const recorded = db
      .prepare(
        "SELECT sum(json_extract(counts,'$.opportunities')) AS n FROM stats_fielding_totals WHERE player_id='' AND position='ALL'",
      )
      .get()?.n;
    expect(recorded).toBe(
      db.prepare('SELECT count(*) AS n FROM stats_fielding_opportunities').get()?.n,
    );
    const opportunities = db
      .prepare('SELECT count(*) AS n FROM stats_fielding_opportunities')
      .get()?.n;
    db.exec('SAVEPOINT fielding_upgrade_check; DROP TABLE stats_fielding_opportunities');
    fieldingOpportunitiesSchema(db);
    expect(db.prepare('SELECT count(*) AS n FROM stats_fielding_opportunities').get()?.n).toBe(
      opportunities,
    );
    const upgradeGame = String(
      db.prepare('SELECT game_id FROM stats_fielding_opportunities LIMIT 1').get()!.game_id,
    );
    db.prepare('DELETE FROM stats_fielding_receipts WHERE game_id=?').run(upgradeGame);
    expect(rollupFielding(db, upgradeGame)).toBe(true);
    expect(db.prepare('SELECT count(*) AS n FROM stats_fielding_opportunities').get()?.n).toBe(
      opportunities,
    );
    db.exec('ROLLBACK TO fielding_upgrade_check; RELEASE fielding_upgrade_check');
    inTransaction(db, () => pruneHistory(db, 0));
    expect(db.prepare('SELECT count(*) AS n FROM stats_fielding_opportunities').get()?.n).toBe(
      opportunities,
    );
    const retried = String(
      db.prepare('SELECT game_id FROM stats_fielding_receipts LIMIT 1').get()!.game_id,
    );
    expect(inTransaction(db, () => rollupFielding(db, retried))).toBe(false);
    expect(db.prepare('SELECT count(*) AS n FROM stats_fielding_opportunities').get()?.n).toBe(
      opportunities,
    );
    reseedLeagues(db, 82, 'short');
    expect(db.prepare('SELECT count(*) AS n FROM stats_receipts').get()?.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM manager_stats_receipts').get()?.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM manager_working_plans').get()?.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM manager_strategy_receipts').get()?.n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM manager_stats').get()?.n).toBe(0);
    expect(read(parseStatsQuery({})).total).toBe(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 15000);
