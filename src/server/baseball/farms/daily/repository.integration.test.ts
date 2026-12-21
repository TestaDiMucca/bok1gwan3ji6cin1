import { expect, it } from 'vitest';
import { readWorld } from '#server/application/management/world/world';
import { playerWorkloadHistory } from '#server/baseball/league/workload/history/player-history';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { readCurrentSeasons } from '#server/baseball/league/repository';
import { resetCurrentSeasons, reseedLeagues } from '#server/application/management/world/world-maintenance';
import { syncClubSeasons } from '#server/baseball/offseason/finance/ordinals';
import { createLeaguePlayback } from '#server/baseball/league/running/league-playback';
import { resultWrite } from '#server/baseball/league/history/game-checkpoints';
import { rollupGame } from '#server/baseball/statistics/summaries/rollup';
import { rollupPitchingMilestones } from '#server/baseball/statistics/summaries/rollup';
import { rollupSituational } from '#server/baseball/statistics/summaries/situational-rollup';
import { applyGameReadiness } from '#server/baseball/players/readiness/repository';
import { careerSummaryCredits } from '#server/baseball/league/stats/career/summary-credits';
import { readPlayerCareer } from '#server/baseball/league/stats/career/career-repository';
import { createStatsReader } from '#server/baseball/statistics/reader';
import { parseStatsQuery } from '#server/baseball/statistics/query';
import {
  privateFarmEvidenceLimit,
  readPrivateFarmExperience,
} from '#server/baseball/farms/evidence/summaries';
import { scheduledGameContext } from '#server/baseball/league/scheduling/schedule-repository';
import type { GameEvent } from '#models/game-result';
import {
  applyFarmDailyWrite,
  finalizeFarmGame,
  pendingFarmDay,
  pruneFarmHistory,
} from './repository.ts';
import {
  ensureDefaultFarm,
  provisionPendingDefaultFarms,
} from '#server/baseball/farms/provisioning/default-farms';

function write(
  db: ReturnType<typeof openLeagueDatabase>,
  input: Parameters<typeof applyFarmDailyWrite>[1],
) {
  inTransaction(db, () => applyFarmDailyWrite(db, input));
}

it('claims one world date, skips missed dates as a range, and does not repeat the slate', () => {
  using db = openLeagueDatabase();
  const start = Date.parse('2026-06-01T00:00:00Z');
  write(db, { kind: 'initialize', now: start, timeZone: 'UTC' });
  write(db, { kind: 'claim', now: Date.parse('2026-06-03T19:01:00Z') });
  expect(db.prepare('SELECT local_date,status FROM farm_days').get()).toEqual({
    local_date: '2026-06-03',
    status: 'off-day',
  });
  write(db, { kind: 'claim', now: Date.parse('2026-06-03T20:00:00Z') });
  write(db, { kind: 'claim', now: Date.parse('2026-06-07T19:01:00Z') });
  expect(db.prepare('SELECT first_date,last_date FROM farm_skipped_ranges').get()).toEqual({
    first_date: '2026-06-04',
    last_date: '2026-06-06',
  });
  expect(db.prepare('SELECT local_date FROM farm_days ORDER BY local_date').all()).toEqual([
    { local_date: '2026-06-03' },
    { local_date: '2026-06-07' },
  ]);
});

it('freezes active automatic farm games and commits private summaries with readiness and receipts', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 44, preset: 'short' });
  const start = Date.parse('2026-06-01T00:00:00Z');
  write(db, { kind: 'initialize', now: start, timeZone: 'UTC' });
  write(db, { kind: 'claim', now: Date.parse('2026-06-01T19:01:00Z') });
  while (pendingFarmDay(db)?.status === 'preparing')
    write(db, { kind: 'prepare', now: Date.parse('2026-06-01T19:02:00Z') });
  const day = pendingFarmDay(db);
  expect(
    day,
    JSON.stringify({
      days: db.prepare('SELECT * FROM farm_days').all(),
      batches: db.prepare('SELECT * FROM farm_day_build_batches').all(),
      teams: db.prepare('SELECT * FROM farm_day_teams').all(),
    }),
  ).toBeTruthy();
  if (!day) throw new Error('Expected a pending farm day.');
  expect(day.games).toHaveLength(1);
  expect(db.prepare('SELECT sum(games) AS games FROM farm_pool_team_metrics').get()?.games).toBe(
    10,
  );
  const readStats = createStatsReader(db);
  const ordinaryStatsBeforeFarmFinal = readStats(parseStatsQuery({}));
  expect(day.games.every(({ status, inputs }) => status === 'live' && inputs)).toBe(true);
  const game = day.games[0];
  expect(readWorld(db).clubs.some(({ id }) => String(id).startsWith('farm:'))).toBe(false);
  expect(scheduledGameContext(db, game.gameId, '__farm_pool__earth')).toBeUndefined();
  const frozen = JSON.parse(String(game.inputs)) as Parameters<typeof createLeaguePlayback>[0];
  expect(
    Object.values(frozen.readiness!.players).every(({ competition }) => competition === 'earth'),
  ).toBe(true);

  const playback = createLeaguePlayback(frozen);
  const events: GameEvent[] = [];
  while (playback.snapshot().status === 'playing') {
    const event = playback.advance();
    if (event) events.push(event);
  }
  const final = playback.snapshot();
  if (final.status !== 'final') throw new Error('Expected a final farm game.');
  inTransaction(db, () => {
    db.prepare("UPDATE league_game_runs SET snapshot=?,cursor=?,status='live' WHERE game_id=?").run(
      JSON.stringify(final),
      events.length,
      game.gameId,
    );
    const insertEvent = db.prepare(
      'INSERT INTO league_game_events(game_id,sequence,event) VALUES(?,?,?)',
    );
    events.forEach((event, index) =>
      insertEvent.run(game.gameId, index + 1, JSON.stringify(event)),
    );
    const finalWrite = resultWrite(
      game.gameId,
      final.result,
      Date.parse('2026-06-01T22:00:00Z'),
      playback.pitchingDecisions(),
      final,
    );
    db.prepare(finalWrite.sql).run(...finalWrite.values);
    db.prepare("UPDATE league_game_runs SET status='final' WHERE game_id=?").run(game.gameId);
    expect(
      pendingFarmDay(db)?.games.some(
        ({ gameId, status }) => gameId === game.gameId && status === 'final',
      ),
    ).toBe(true);
    rollupGame(db, game.gameId);
    rollupPitchingMilestones(db, game.gameId);
    rollupSituational(db, game.gameId, playback.situationalStats());
    applyGameReadiness(db, game.gameId);
    finalizeFarmGame(db, game.gameId, Date.parse('2026-06-01T22:00:00Z'));
  });
  expect(
    db.prepare('SELECT status FROM league_game_runs WHERE game_id=?').get(game.gameId),
  ).toEqual({ status: 'final' });
  expect(
    db.prepare('SELECT 1 FROM farm_final_receipts WHERE game_id=?').get(game.gameId),
  ).toBeTruthy();
  const workload = playerWorkloadHistory(
    db,
    frozen.fixture.home.startingPitcher.id,
    frozen.fixture.home.id,
  );
  expect(workload.some(({ id, pitches }) => id === game.gameId && pitches > 0)).toBe(true);
  expect(
    db.prepare('SELECT 1 FROM stats_pitching_milestone_receipts WHERE game_id=?').get(game.gameId),
  ).toBeTruthy();
  expect(
    db.prepare('SELECT 1 FROM stats_situational_receipts WHERE game_id=?').get(game.gameId),
  ).toBeTruthy();
  inTransaction(db, () => pruneFarmHistory(db, '2026-07-02'));
  expect(
    playerWorkloadHistory(db, frozen.fixture.home.startingPitcher.id, frozen.fixture.home.id),
  ).toEqual(workload);
  expect(
    db.prepare('SELECT 1 FROM league_game_results WHERE game_id=?').get(game.gameId),
  ).toBeTruthy();
  expect(
    db.prepare('SELECT count(*) AS n FROM league_game_events WHERE game_id=?').get(game.gameId)?.n,
  ).toBe(0);
  const compact = db
    .prepare('SELECT inputs,snapshot FROM league_game_runs WHERE game_id=?')
    .get(game.gameId)!;
  expect(compact.snapshot).toBe('{}');
  expect(JSON.parse(String(compact.inputs)).fixture.home.startingPitcher.id).toBe(
    frozen.fixture.home.startingPitcher.id,
  );
  expect(db.prepare('SELECT 1 FROM stats_receipts WHERE game_id=?').get(game.gameId)).toBeTruthy();
  inTransaction(db, () => expect(rollupGame(db, game.gameId)).toBe(false));
  expect(
    db.prepare('SELECT count(*) AS n FROM farm_day_player_claims WHERE game_id=?').get(game.gameId)
      ?.n,
  ).toBeGreaterThan(0);
  expect(
    db
      .prepare("SELECT count(*) AS n FROM stats_player_totals WHERE season_id LIKE 'farm-period:%'")
      .get()?.n,
  ).toBeGreaterThan(0);
  expect(readStats(parseStatsQuery({}))).toBe(ordinaryStatsBeforeFarmFinal);

  const known = String(
    db
      .prepare(
        "SELECT player_id FROM stats_player_totals WHERE season_id LIKE 'farm-period:%' LIMIT 1",
      )
      .get()?.player_id,
  );
  expect(readPlayerCareer(db, known)).toBeUndefined();
  expect(readPrivateFarmExperience(db, [known], 'sun', 2026).get(known)).toBe(true);
  expect(readPrivateFarmExperience(db, [known], 'earth', 2026).get(known)).toBe(false);
  expect(() =>
    readPrivateFarmExperience(
      db,
      Array.from({ length: privateFarmEvidenceLimit + 1 }, (_, index) => `candidate-${index}`),
      'sun',
      2026,
    ),
  ).toThrow('Invalid private farm evidence request.');
  db.prepare('UPDATE players SET public_known=1 WHERE id=?').run(known);
  const farmCareer = readPlayerCareer(db, known)?.farm;
  expect(farmCareer?.seasons).toHaveLength(1);
  expect(farmCareer?.totals.fieldingAvailability).toBe('recorded');
  expect(careerSummaryCredits(db, known).size).toBe(0);
  expect(readCurrentSeasons(db).some(({ id }) => id.startsWith('farm-period:'))).toBe(false);
  syncClubSeasons(db);
  expect(
    db
      .prepare(
        "SELECT count(*) AS count FROM club_season_ordinals WHERE season_id LIKE 'farm-period:%'",
      )
      .get()?.count,
  ).toBe(0);
  const farmTotals = db
    .prepare(
      "SELECT count(*) AS count FROM stats_player_totals WHERE season_id LIKE 'farm-period:%'",
    )
    .get()?.count;
  expect(resetCurrentSeasons(db, Date.parse('2026-06-02T00:00:00Z'))).toBe(1);
  expect(
    db
      .prepare(
        "SELECT count(*) AS count FROM stats_player_totals WHERE season_id LIKE 'farm-period:%'",
      )
      .get()?.count,
  ).toBe(farmTotals);
  db.exec(`UPDATE league_game_results SET box_score=json_set(box_score,
    '$.home.batting',json('[]'),'$.away.batting',json('[]'),
    '$.home.pitchingAppearances',json('[]'),'$.away.pitchingAppearances',json('[]'),
    '$.home.fielding',json('[]'),'$.away.fielding',json('[]'))
    WHERE game_id IN (SELECT id FROM scheduled_games WHERE season_id LIKE 'farm-period:%')`);
  const withoutDetails = readPlayerCareer(db, known)?.farm;
  expect(withoutDetails?.seasons).toHaveLength(1);
  expect(withoutDetails?.seasons[0]?.batting).toEqual(farmCareer?.seasons[0]?.batting);
  expect(withoutDetails?.seasons[0]?.fieldingAvailability).toBe('unavailable');
});

it('blocks and clears a claimed batch when its automatic farm is replaced before preparation', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 45, preset: 'short' });
  write(db, { kind: 'initialize', now: Date.parse('2026-06-01T00:00:00Z'), timeZone: 'UTC' });
  write(db, { kind: 'claim', now: Date.parse('2026-06-01T19:01:00Z') });
  write(db, { kind: 'prepare', now: Date.parse('2026-06-01T19:02:00Z') });
  const pendingBatch = db
    .prepare(
      "SELECT team_ids FROM farm_day_build_batches WHERE local_date='2026-06-01' AND status='pending' ORDER BY league_class,batch_index LIMIT 1",
    )
    .get();
  if (!pendingBatch) throw new Error('Expected another farm batch.');
  const secondBatchTeam = (JSON.parse(String(pendingBatch.team_ids)) as string[])[0];
  db.prepare('UPDATE club_farm_links SET active=0 WHERE farm_team_id=?').run(secondBatchTeam);
  write(db, { kind: 'prepare', now: Date.parse('2026-06-01T19:03:00Z') });
  expect(
    db.prepare("SELECT status,blocked_reason FROM farm_days WHERE local_date='2026-06-01'").get(),
  ).toMatchObject({ status: 'blocked' });
  expect(
    db.prepare("SELECT count(*) AS n FROM scheduled_games WHERE id LIKE 'farm-game:%'").get()?.n,
  ).toBe(0);
});

it('reseed removes farm-only history and resets the daily cursor', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 46, preset: 'short' });
  inTransaction(db, () => {
    ensureDefaultFarm(db, 'north-1', Date.parse('2026-06-01T19:01:00Z'));
    ensureDefaultFarm(db, 'north-2', Date.parse('2026-06-01T19:01:00Z'));
    let pending = 1;
    while (pending > 0)
      pending = provisionPendingDefaultFarms(db, {
        farmLimit: 1,
        playerBatchSize: 25,
        now: Date.parse('2026-06-01T19:01:00Z'),
      });
    applyFarmDailyWrite(db, {
      kind: 'initialize',
      now: Date.parse('2026-06-01T00:00:00Z'),
      timeZone: 'UTC',
    });
    applyFarmDailyWrite(db, { kind: 'claim', now: Date.parse('2026-06-01T19:01:00Z') });
    while (
      db.prepare("SELECT status FROM farm_days WHERE local_date='2026-06-01'").get()?.status ===
      'preparing'
    )
      applyFarmDailyWrite(db, { kind: 'prepare', now: Date.parse('2026-06-01T19:02:00Z') });
  });
  db.prepare("UPDATE farm_settings SET daily_time='20:30',last_date='2026-06-01'").run();
  expect(db.prepare('SELECT count(*) AS count FROM farm_day_teams').get()?.count).toBeGreaterThan(
    0,
  );
  expect(reseedLeagues(db, 47, 'short')).toBe(2);
  expect(db.prepare('SELECT count(*) AS count FROM farm_day_teams').get()?.count).toBe(0);
  expect(db.prepare('SELECT count(*) AS count FROM farm_days').get()?.count).toBe(0);
  expect(db.prepare('SELECT count(*) AS count FROM club_farm_links').get()?.count).toBeGreaterThan(
    0,
  );
  expect(
    db.prepare('SELECT count(*) AS count FROM farm_provisioning').get()?.count,
  ).toBeGreaterThan(0);
  expect(db.prepare('SELECT daily_time,last_date,last_outcome FROM farm_settings').get()).toEqual({
    daily_time: '20:30',
    last_date: null,
    last_outcome: null,
  });
});

it.each(['renewing', 'market', 'repair', 'ready'])(
  'keeps depleted offseason farms out of daily preparation (%s)',
  (phase) => {
    using db = openLeagueDatabase();
    initializeLeague(db, { seed: 44, preset: 'short' });
    initializeLeague(db, { seed: 45, preset: 'short', league: 'coastal' });
    const start = Date.parse('2026-06-01T00:00:00Z');
    write(db, { kind: 'initialize', now: start, timeZone: 'UTC' });
    db.prepare(
      "INSERT INTO offseason_windows(season_id,league_id,phase,seed,policy_version) VALUES('continental-1','continental',?,44,'offseason-market-v1')",
    ).run(phase);
    write(db, { kind: 'claim', now: Date.parse('2026-06-01T19:01:00Z') });
    const scheduled = db
      .prepare(
        `SELECT DISTINCT d.league_id AS league FROM farm_day_build_batches b,json_each(b.team_ids) ids
    JOIN club_farm_links f ON f.farm_team_id=ids.value JOIN teams t ON t.id=f.parent_team_id
    JOIN divisions d ON d.id=t.division_id WHERE b.local_date='2026-06-01' ORDER BY league`,
      )
      .all();
    expect(scheduled.map(({ league }) => league)).toEqual(
      phase === 'ready' ? ['coastal', 'continental'] : ['coastal'],
    );
  },
);

it('records an off-day for a claimed pair if an employer enters the market before freeze', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 44, preset: 'short' });
  const start = Date.parse('2026-06-01T00:00:00Z');
  write(db, { kind: 'initialize', now: start, timeZone: 'UTC' });
  write(db, { kind: 'claim', now: Date.parse('2026-06-01T19:01:00Z') });
  const batch = db
    .prepare(
      'SELECT team_ids FROM farm_day_build_batches ORDER BY league_class,batch_index LIMIT 1',
    )
    .get()!;
  const [first, opponent] = JSON.parse(String(batch.team_ids)) as string[];
  const parent = db
    .prepare('SELECT parent_team_id AS id FROM club_farm_links WHERE farm_team_id=?')
    .get(first)!.id;
  // This small window contains only one employer so the other saved pairs remain eligible.
  db.prepare(
    "INSERT INTO seasons(id,league_id,number,seed,preset,classification,rules,tuning_profile,engine,scorer_version) SELECT 'held-window',league_id,999,44,preset,classification,rules,tuning_profile,engine,scorer_version FROM seasons WHERE id='continental-1'",
  ).run();
  db.prepare(
    "INSERT INTO season_divisions SELECT 'held-window',division_id,name,ordinal FROM season_divisions WHERE season_id='continental-1'",
  ).run();
  db.prepare(
    "INSERT INTO season_clubs SELECT 'held-window',division_id,team_id,ordinal,time_zone FROM season_clubs WHERE season_id='continental-1' AND team_id=?",
  ).run(parent);
  db.prepare(
    "INSERT INTO offseason_windows(season_id,league_id,phase,seed,policy_version) VALUES('held-window','continental','market',44,'offseason-market-v1')",
  ).run();
  while (pendingFarmDay(db)?.status === 'preparing')
    write(db, { kind: 'prepare', now: Date.parse('2026-06-01T19:02:00Z') });
  expect(
    db
      .prepare(
        'SELECT team_id,bye,game_id FROM farm_day_teams WHERE team_id IN (?,?) ORDER BY team_id',
      )
      .all(first, opponent),
  ).toEqual([first, opponent].sort().map((id) => ({ team_id: id, bye: 1, game_id: null })));
  expect(
    Number(
      db.prepare('SELECT count(*) AS n FROM farm_day_teams WHERE game_id IS NOT NULL').get()!.n,
    ),
  ).toBeGreaterThan(0);
  const before = db.prepare('SELECT count(*) AS n FROM farm_day_teams').get()!.n;
  write(db, { kind: 'prepare', now: Date.parse('2026-06-01T19:03:00Z') });
  expect(db.prepare('SELECT count(*) AS n FROM farm_day_teams').get()!.n).toBe(before);
});
