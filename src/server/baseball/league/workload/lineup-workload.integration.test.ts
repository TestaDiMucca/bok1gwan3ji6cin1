import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { recentLineupWorkload, recentLineupWorkloadWithCatching } from './lineup-workload.ts';
import { initializeInterleague, initializeLeague } from '#server/baseball/league/repository';

it('reads the owning club’s durable cards for shared and ordinary games without counting forfeited play', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, {
    seed: 81,
    preset: 'full',
    mode: 'real-time',
    openingDate: '2027-04-01',
  });
  const shared = db
    .prepare(
      `SELECT id, slate, away_team_id AS away, scheduled_at AS scheduledAt
    FROM scheduled_games WHERE away_season_id='continental-1' ORDER BY slate DESC LIMIT 1`,
    )
    .get()!;
  const club = String(shared.away);
  const season = 'continental-1';
  const earlier = db
    .prepare(
      `SELECT id, home_team_id AS home FROM scheduled_games WHERE season_id=? AND away_season_id IS NULL
    AND slate<? AND (away_team_id=? OR home_team_id=?) ORDER BY slate DESC LIMIT 4`,
    )
    .all(season, shared.slate, club, club);
  const card = {
    lineup: [
      { id: 'catcher', position: 'C' },
      { id: 'designated', position: 'DH' },
    ],
  };
  const box = {
    batting: [{ playerId: 'catcher', hits: 1, walks: 1, atBats: 3 }],
    details: {
      batting: {
        catcher: { hitByPitch: 0, sacrificeFlies: 0, plateAppearances: 4, totalBases: 2 },
      },
    },
    fielding: [{ playerId: 'catcher', position: 'C', outs: 27 }],
  };
  const saveGame = (id: string, side: 'away' | 'home', countsStats: number) => {
    db.prepare(
      `INSERT INTO league_game_runs (game_id,inputs,snapshot,cursor,status,inning,batting,
      away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?,?,'{}',0,'final',9,'home',3,1,1,1,0,0)`,
    ).run(id, JSON.stringify({ fixture: { [side]: card } }));
    db.prepare(
      `INSERT INTO league_game_results (game_id,completed_at,box_score,home_runs_by_batter,detail_retained,counts_stats)
      VALUES (?, 0, ?, '{}', 0, ?)`,
    ).run(id, JSON.stringify({ [side]: box }), countsStats);
  };
  saveGame(String(shared.id), 'away', 1);
  for (const [index, row] of earlier.entries())
    saveGame(String(row.id), row.home === club ? 'home' : 'away', Number(index !== 0));

  const result = recentLineupWorkload(
    db,
    club,
    season,
    Number(shared.scheduledAt) + 48 * 60 * 60 * 1000,
  );
  expect(result.recent.get('catcher')).toEqual({
    consecutiveStarts: 4,
    consecutiveFieldStarts: 4,
    consecutiveCatcherStarts: 4,
    catcherOuts: 108,
  });
  expect(result.recent.get('designated')).toEqual({
    consecutiveStarts: 4,
    consecutiveFieldStarts: 0,
    consecutiveCatcherStarts: 0,
    catcherOuts: 0,
  });
  expect(result.seasonBatting.get('catcher')).toEqual({
    plateAppearances: 16,
    onBase: 0.5,
    slugging: 2 / 3,
  });
  expect(result.scheduledBreak).toBe(true);
  expect(recentLineupWorkload(db, club, season).scheduledBreak).toBeUndefined();
});

it('keeps earlier catcher outs for a catcher who missed the latest game', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const club = String(
    db.prepare('SELECT home_team_id AS id FROM scheduled_games LIMIT 1').get()!.id,
  );
  const season = String(
    db
      .prepare('SELECT season_id AS id FROM scheduled_games WHERE home_team_id=? LIMIT 1')
      .get(club)!.id,
  );
  const games = db
    .prepare(
      `SELECT id, home_team_id AS home FROM scheduled_games WHERE season_id=? AND (home_team_id=? OR away_team_id=?) ORDER BY slate DESC LIMIT 4`,
    )
    .all(season, club, club);
  expect(games).toHaveLength(4);
  games.forEach(({ id, home }, index) => {
    const side = home === club ? 'home' : 'away';
    const catcher = index === 0 ? 'starter' : 'backup';
    db.prepare(
      `INSERT INTO league_game_runs (game_id,inputs,snapshot,cursor,status,inning,batting,
      away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?,?,'{}',0,'final',9,'home',3,1,1,1,0,0)`,
    ).run(
      String(id),
      JSON.stringify({ fixture: { [side]: { lineup: [{ id: catcher, position: 'C' }] } } }),
    );
    db.prepare(
      `INSERT INTO league_game_results (game_id,completed_at,box_score,home_runs_by_batter,detail_retained,counts_stats)
      VALUES (?, 0, ?, '{}', 0, 1)`,
    ).run(
      String(id),
      JSON.stringify({ [side]: { fielding: [{ playerId: catcher, position: 'C', outs: 27 }] } }),
    );
  });
  const { workload, catcherGames } = recentLineupWorkloadWithCatching(db, club, season);
  expect(workload.recent.has('backup')).toBe(false);
  expect(catcherGames.complete).toBe(true);
  expect(catcherGames.byPlayer.get('backup')).toEqual([0, 27, 27, 27]);
  expect(catcherGames.byPlayer.get('starter')).toEqual([27, 0, 0, 0]);
});
