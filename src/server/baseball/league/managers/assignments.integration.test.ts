import { expect, it } from 'vitest';
import { inTransaction } from '#server/infrastructure/storage/database';
import { rollupManagerGame, backfillManagerStats } from './summary.ts';
import { initializeLeague, readSeason, readTeam } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { publishDraft, readDraft, saveDraft } from '#server/application/management/leagues/drafts';
import { readManagerProfile } from './profile.ts';
import { clubManagerOptions, readSeasonManager } from './assignments.ts';

it('offers world managers across leagues and preserves past assignments when another club appoints one', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 31, preset: 'short' });
  initializeLeague(db, { seed: 32, preset: 'short', league: 'coastal' });
  const source = readSeason(db)!;
  const target = readSeason(db, 'coastal')!;
  const sourceClub = String(
    db.prepare('SELECT team_id FROM season_clubs WHERE season_id=? LIMIT 1').get(source.id)!
      .team_id,
  );
  const targetClub = String(
    db.prepare('SELECT team_id FROM season_clubs WHERE season_id=? LIMIT 1').get(target.id)!
      .team_id,
  );
  const manager = readSeasonManager(db, source.id, sourceClub)!;
  expect(clubManagerOptions(db, targetClub).some(({ id }) => id === manager.id)).toBe(false);
  db.prepare('INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,?,?)').run(
    source.id,
    '[]',
    sourceClub,
  );
  db.prepare('INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,?,?)').run(
    target.id,
    '[]',
    targetClub,
  );
  expect(clubManagerOptions(db, targetClub).some(({ id }) => id === manager.id)).toBe(true);
  const draft = readDraft(db, 'coastal');
  const saved = saveDraft(db, 'coastal', {
    revision: draft.revision,
    draft: {
      ...draft.draft,
      divisions: draft.draft.divisions.map((division) => ({
        ...division,
        teams: division.teams.map((team) =>
          team.id === targetClub ? { ...team, managerId: manager.id } : team,
        ),
      })),
    },
  });
  expect(publishDraft(db, 'coastal', saved.revision, undefined).season).toBe(2);
  expect(readSeasonManager(db, source.id, sourceClub)?.id).toBe(manager.id);
  const current = readSeason(db, 'coastal')!;
  expect(readSeasonManager(db, current.id, targetClub)?.id).toBe(manager.id);
  const profile = readManagerProfile(db, manager.id)!;
  expect(profile.assignments.map(({ clubId }) => clubId)).toEqual(
    expect.arrayContaining([sourceClub, targetClub]),
  );
  expect(profile.team?.id).toBe(targetClub);
  expect(profile.league?.id).toBe('coastal');
  expect(clubManagerOptions(db, sourceClub).some(({ id }) => id === manager.id)).toBe(false);
  expect(() =>
    db
      .prepare('UPDATE season_managers SET manager_id=? WHERE season_id=? AND team_id=?')
      .run(`${sourceClub}-manager-2`, source.id, sourceClub),
  ).toThrow('Published manager assignments');
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('includes recorded tactical changes in a team season manager summary', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 37, preset: 'short' });
  const season = readSeason(db)!;
  const game = db
    .prepare(
      'SELECT id,away_team_id FROM scheduled_games WHERE season_id=? AND phase=? ORDER BY slate LIMIT 1',
    )
    .get(season.id, 'regular')!;
  const teamId = String(game.away_team_id);
  const manager = readSeasonManager(db, season.id, teamId)!;
  const moves = {
    away: {
      lineupChanges: 2,
      rotationChanges: 1,
      openingChanges: 2,
      tacticalMoves: 3,
      substitutions: 4,
      mandatoryChanges: 1,
    },
    home: { openingChanges: 0, tacticalMoves: 0, substitutions: 0, mandatoryChanges: 0 },
  };
  db.prepare(
    `INSERT INTO league_game_runs
    (game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES (?, '{}', '{}', 0, 'final', 1, 'home', 2, 1, 0, 0, 0, 0)`,
  ).run(game.id);
  db.prepare(
    `INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter,manager_moves)
    VALUES (?,1,'{}','{}',?)`,
  ).run(game.id, JSON.stringify(moves));

  inTransaction(db, () => {
    rollupManagerGame(db, String(game.id));
    rollupManagerGame(db, String(game.id));
  });
  const team = readTeam(db, teamId, 'continental', season.number)!;
  expect(team.manager?.id).toBe(manager.id);
  expect(team.manager?.seasonStats.regular).toMatchObject({
    games: 1,
    wins: 1,
    losses: 0,
    lineupChanges: 2,
    rotationChanges: 1,
    tacticalMoves: 3,
    mandatoryChanges: 1,
  });
  expect(team.manager?.seasonStats.regular).not.toHaveProperty('substitutions');
  expect(db.prepare('SELECT substitutions FROM manager_stats WHERE team_id=?').get(teamId)).toEqual(
    {
      substitutions: 0,
    },
  );
  expect(readManagerProfile(db, manager.id)?.assignments[0].regular.mandatoryChanges).toBe(1);
  expect(team.manager?.seasonStats.postseason.games).toBe(0);
  db.exec('DELETE FROM manager_stats; DELETE FROM manager_stats_receipts');
  expect(inTransaction(db, () => backfillManagerStats(db, 1))).toBe(1);
  expect(inTransaction(db, () => backfillManagerStats(db, 1))).toBe(0);
  expect(
    readTeam(db, teamId, 'continental', season.number)?.manager?.seasonStats.regular.games,
  ).toBe(1);
});

it('fills vacant jobs by city population and generates managers for shortages', async () => {
  const { startSeasonManagers } = await import('./assignments.ts');
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 34, preset: 'short' });
  const teams = db
    .prepare(
      `SELECT sc.team_id AS id,t.city_id AS city FROM season_clubs sc
    JOIN teams t ON t.id=sc.team_id WHERE sc.season_id='continental-1' AND t.city_id IS NOT NULL ORDER BY sc.team_id`,
    )
    .all();
  const small = teams[0];
  const large = teams.find((team) => team.city !== small.city)!;
  db.prepare('UPDATE world_cities SET population=100 WHERE id=?').run(small.city!);
  db.prepare('UPDATE world_cities SET population=900000 WHERE id=?').run(large.city!);
  db.prepare('DELETE FROM season_managers WHERE season_id=? AND team_id IN (?,?)').run(
    'continental-1',
    small.id!,
    large.id!,
  );
  db.exec(`DELETE FROM managers WHERE id NOT IN (SELECT manager_id FROM season_managers)
    AND id <> (SELECT min(id) FROM managers WHERE id NOT IN (SELECT manager_id FROM season_managers))`);
  startSeasonManagers(db, ['continental-1'], 100);
  expect(readSeasonManager(db, 'continental-1', String(large.id))).toBeDefined();
  expect(readSeasonManager(db, 'continental-1', String(small.id))).toBeDefined();
  expect(readSeasonManager(db, 'continental-1', String(small.id))?.id).not.toBe(
    readSeasonManager(db, 'continental-1', String(large.id))?.id,
  );
  expect(readSeason(db)?.startedAt).toBe(100);
  startSeasonManagers(db, ['continental-1'], 200);
  expect(readSeason(db)?.startedAt).toBe(100);
});

it('reserves explicit selections before retaining other clubs’ former managers', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 35, preset: 'short' });
  const season = readSeason(db)!;
  const ids = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id')
    .all(season.id)
    .map((row) => String(row.team_id));
  const manager = readSeasonManager(db, season.id, ids[0])!;
  db.prepare('INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,?,?)').run(
    season.id,
    '[]',
    ids[0],
  );
  const draft = readDraft(db, 'continental');
  const saved = saveDraft(db, 'continental', {
    revision: draft.revision,
    draft: {
      ...draft.draft,
      divisions: draft.draft.divisions.map((division) => ({
        ...division,
        teams: division.teams.map((team) =>
          team.id === ids.at(-1) ? { ...team, managerId: manager.id } : team,
        ),
      })),
    },
  });
  expect(publishDraft(db, 'continental', saved.revision, undefined).season).toBe(2);
  expect(readSeasonManager(db, 'continental-2', ids.at(-1)!)?.id).toBe(manager.id);
  expect(readSeasonManager(db, 'continental-2', ids[0])).toBeUndefined();
});

it('backfills each side of a shared game into the correct manager season', async () => {
  const { initializeInterleague } = await import('#server/baseball/league/repository');
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 81, preset: 'full' });
  const game = db
    .prepare(
      'SELECT id,season_id,away_season_id,home_team_id,away_team_id FROM scheduled_games WHERE away_season_id IS NOT NULL LIMIT 1',
    )
    .get()!;
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,'{}','{}',0,'final',1,'home',2,1,0,0,0,0)`,
  ).run(game.id!);
  const moves = JSON.stringify({
    away: { openingChanges: 1, tacticalMoves: 2, substitutions: 3, mandatoryChanges: 4 },
    home: { openingChanges: 2, tacticalMoves: 3, substitutions: 4, mandatoryChanges: 5 },
  });
  db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter,manager_moves,counts_stats) VALUES(?,1,'{}','{}',?,0)",
  ).run(game.id!, moves);
  expect(inTransaction(db, () => backfillManagerStats(db, 1))).toBe(1);
  const rows = db
    .prepare(
      'SELECT season_id,team_id,wins,losses,tactical_moves FROM manager_stats ORDER BY team_id',
    )
    .all();
  expect(rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        season_id: game.away_season_id,
        team_id: game.away_team_id,
        wins: 1,
        losses: 0,
        tactical_moves: 2,
      }),
      expect.objectContaining({
        season_id: game.season_id,
        team_id: game.home_team_id,
        wins: 0,
        losses: 1,
        tactical_moves: 3,
      }),
    ]),
  );
});
