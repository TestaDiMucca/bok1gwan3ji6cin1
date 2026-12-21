import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason, readTeamRoster } from '#server/baseball/league/repository';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { startGameWrite } from '#server/baseball/league/history/game-checkpoints';
import { readBurden, recordInjuryExposure } from './injury.ts';
import { roleEvidence } from './career.ts';

it('records frozen ordinary injury exposure once after a counted final', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const season = readSeason(db)!;
  const game = db
    .prepare(
      `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,
    away_team_id AS awayId,home_team_id AS homeId,scheduled_at AS scheduledAt,phase
    FROM scheduled_games WHERE phase='regular' ORDER BY slate,slot LIMIT 1`,
    )
    .get() as unknown as Parameters<typeof freezeGame>[2];
  const player = readTeamRoster(db, game.awayId)!.lineup[0]!.id;
  const dh = readTeamRoster(db, game.awayId)!.lineup[1]!.id;
  db.prepare(
    'INSERT INTO player_injuries(club_id,player_id,after_completed,games_out) VALUES(?,?,0,2)',
  ).run(game.awayId, player);
  const frozen = freezeGame(db, new Map([[season.id, season]]), game, 1);
  expect(frozen.injuryExposure?.players.find(({ playerId }) => playerId === player)?.missed).toBe(
    1,
  );
  db.prepare('DELETE FROM player_injuries WHERE player_id=?').run(player);
  const checkpoint = createPlayback(frozen).snapshot();
  const start = startGameWrite(game.id, frozen, checkpoint);
  db.prepare(start.sql).run(...start.values);
  db.prepare(
    `INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter,counts_stats)
    VALUES(?,1,?,'{}',1)`,
  ).run(
    game.id,
    JSON.stringify({
      away: {
        batting: [
          { playerId: player, atBats: 3, walks: 1 },
          { playerId: dh, atBats: 4, walks: 1 },
        ],
        battingOrder: [
          { playerId: player, slot: 1, roles: ['LF', 'DH'] },
          { playerId: 'replacement', slot: 1, roles: ['PH'] },
          { playerId: dh, slot: 2, roles: ['DH'] },
        ],
        fielding: [
          { playerId: player, position: 'LF', outs: 6 },
          { playerId: player, position: 'DH', outs: 0 },
          { playerId: dh, position: 'DH', outs: 0 },
          ...Array.from({ length: 8 }, (_, i) => ({
            playerId: `other-${i}`,
            position: 'C',
            outs: 12,
          })),
        ],
        pitchingAppearances: [{ playerId: player, outs: 3, started: true }],
      },
    }),
  );
  recordInjuryExposure(db, game.id);
  recordInjuryExposure(db, game.id);
  expect(readBurden(db, player).years[0]).toMatchObject({ scheduled: 1, missed: 1 });
  expect(
    db
      .prepare(
        `SELECT batting_pa,field_outs,dh_outs,pitching_outs,start_outs
    FROM injury_game_exposure WHERE player_id=?`,
      )
      .get(player),
  ).toMatchObject({
    batting_pa: 0,
    field_outs: 0,
    dh_outs: 0,
    pitching_outs: 3,
    start_outs: 3,
  });
  expect(
    db.prepare('SELECT batting_pa,dh_outs FROM injury_game_exposure WHERE player_id=?').get(dh),
  ).toMatchObject({ batting_pa: 5, dh_outs: 11 });
  const year = frozen.injuryExposure!.year;
  db.prepare(
    `UPDATE injury_game_exposure SET batting_pa=100,field_outs=50,dh_outs=50,
    pitching_outs=100,start_outs=25 WHERE player_id=?`,
  ).run(player);
  expect(roleEvidence(db, player, year + 1, false)).toBe(0.25);
  expect(roleEvidence(db, player, year + 1, true)).toBe(0.75);
  expect(roleEvidence(db, player, year + 3, false)).toBe(0);
  db.prepare('DELETE FROM league_game_results WHERE game_id=?').run(game.id);
  expect(readBurden(db, player).observed).toBeUndefined();
});
