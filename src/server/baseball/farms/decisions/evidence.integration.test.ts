import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { decisionCooldown, performanceObservation, reversalBlocked } from './evidence.ts';

it('keeps a qualifying observation until another exposure block and uses committed games for accelerated cooldowns', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 48, preset: 'short' });
  const player = String(
    db
      .prepare("SELECT id FROM club_roster WHERE team_id='north-1' AND role='batter' LIMIT 1")
      .get()!.id,
  );
  const season = String(
    db.prepare("SELECT id FROM seasons WHERE league_id='continental' LIMIT 1").get()!.id,
  );
  expect(performanceObservation(db, 'north-1', player, season, 'batter', 119, -0.1)).toBe(false);
  expect(performanceObservation(db, 'north-1', player, season, 'batter', 120, -0.1)).toBe(false);
  expect(performanceObservation(db, 'north-1', player, season, 'batter', 139, -0.1)).toBe(false);
  expect(performanceObservation(db, 'north-1', player, season, 'batter', 140, -0.1)).toBe(true);
  expect(performanceObservation(db, 'north-1', player, season, 'batter', 141, -0.1)).toBe(true);
  expect(performanceObservation(db, 'north-1', player, season, 'batter', 142, 0.1)).toBe(false);
  expect(performanceObservation(db, 'north-1', player, season, 'batter', 143, -0.1)).toBe(false);
  expect(performanceObservation(db, 'north-1', player, season, 'batter', 160, null)).toBe(false);
  expect(decisionCooldown({ games: 16, accelerated: true }, 0, 10, 1e12)).toBe(false);
  expect(decisionCooldown({ games: 17, accelerated: true }, 0, 10, 0)).toBe(true);
  expect(decisionCooldown({ games: 100, accelerated: false }, 0, 0, 6 * 86_400_000)).toBe(false);
  inTransaction(db, () =>
    db
      .prepare(
        `INSERT INTO farm_move_receipts
        (operation_key,player_id,from_team_id,to_team_id,slot,reason,completed_at,payload,organization_game_count)
        VALUES(?,?,?,?,1,'demotion',0,'{}',10)`,
      )
      .run('test', player, 'north-1', 'south-1'),
  );
  expect(
    reversalBlocked(
      db,
      player,
      'south-1',
      'north-1',
      { teamId: 'north-1', games: 16, accelerated: true },
      1e12,
    ),
  ).toBe(true);
  expect(
    reversalBlocked(
      db,
      player,
      'south-1',
      'north-1',
      { teamId: 'north-1', games: 17, accelerated: true },
      0,
    ),
  ).toBe(false);
});
