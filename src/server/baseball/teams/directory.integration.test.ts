import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { readTeamDirectory, readTeamFilterOptions } from './directory.ts';
import { createManagedTeam } from '#server/application/management/leagues/clubs';
import { readDraft } from '#server/application/management/leagues/drafts';
import { refreshTeamForm } from '#server/baseball/league/stats/team-form';
import { readTeamContext } from './context.ts';

it('groups all clubs by league and division with current records and team identity', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 2000, preset: 'short' });
  initializeLeague(db, { league: 'coastal', seed: 42, preset: 'short' });
  const leagues = readTeamDirectory(db);
  expect(leagues.map((league) => league.id)).toEqual(['coastal', 'continental']);
  const continental = leagues.find((league) => league.id === 'continental')!;
  expect(continental.divisions).toHaveLength(2);
  const teams = continental.divisions.flatMap((division) => division.teams);
  expect(teams).toHaveLength(10);
  expect(teams.find((team) => team.id === 'north-1')).toMatchObject({
    leagueId: 'continental',
    primaryColor: expect.any(String),
    secondaryColor: expect.any(String),
    location: expect.any(String),
    record: { wins: 0, losses: 0 },
  });
  expect(teams.find((team) => team.id === 'north-1')?.divisionPlace).toBeUndefined();
  const options = readTeamFilterOptions(db);
  expect(options.map(({ id, name }) => ({ id, name }))).toEqual(
    leagues.map(({ id, name }) => ({ id, name })),
  );
  expect(options.find(({ id }) => id === continental.id)?.teams).toEqual(
    expect.arrayContaining(teams.map(({ id, name }) => ({ id, name }))),
  );
  expect(options[0].teams[0]).toEqual({ id: expect.any(String), name: expect.any(String) });
});

it('marks new teams awaiting a published season as pending', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const draft = readDraft(db, 'continental');
  const division = draft.draft.divisions[0];
  const created = createManagedTeam(db, 'continental', {
    revision: draft.revision,
    divisionId: division.id,
    cityId: division.teams[0].cityId,
    name: 'New Club',
    abbreviation: 'NWC',
    park: 'New Park',
    primaryColor: '#123456',
    secondaryColor: '#654321',
  });
  const teams = readTeamDirectory(db)[0].divisions.flatMap((entry) => entry.teams);
  expect(teams.find((team) => team.id === created.id)?.pending).toBe(true);
  expect(teams.find((team) => team.id === 'north-1')?.pending).toBeUndefined();
});

it('shows tied positions using the existing standings and preserves unplayed clubs', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const games = db
    .prepare(
      `SELECT id,home_team_id,away_team_id FROM scheduled_games
    WHERE season_id='continental-1' AND phase='regular' ORDER BY slate,slot LIMIT 2`,
    )
    .all();
  const saveRun =
    db.prepare(`INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,
    away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?,'{}','{}',0,'final',9,'home',1,2,1,2,0,0)`);
  const saveResult =
    db.prepare(`INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter,detail_retained)
    VALUES (?,0,'{}','{}',0)`);
  for (const game of games) {
    saveRun.run(game.id);
    saveResult.run(game.id);
  }
  refreshTeamForm(db, 'continental-1');
  const league = readTeamDirectory(db)[0];
  const clubs = league.divisions.flatMap((division) => division.teams);
  for (const game of games) {
    expect(clubs.find((team) => team.id === game.home_team_id)?.record).toEqual({
      wins: 1,
      losses: 0,
    });
    expect(clubs.find((team) => team.id === game.away_team_id)?.record).toEqual({
      wins: 0,
      losses: 1,
    });
  }
  const division = league.divisions.find((entry) =>
    entry.teams.some((team) => team.id === games[0].home_team_id),
  )!;
  const winners = division.teams.filter((team) => team.record?.wins === 1);
  expect(winners).toHaveLength(2);
  expect(winners.every((team) => team.divisionPlace === 1 && team.tied)).toBe(true);
});

it('lists clubs before a season is published and uses their current home city and colors', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 2000, preset: 'short' });
  db.prepare('UPDATE seasons SET schedule_published=0 WHERE league_id=?').run('continental');
  const city = db.prepare('SELECT city_id FROM teams WHERE id=?').get('north-1')!;
  db.prepare('UPDATE world_cities SET name=? WHERE id=?').run('New Harbor', city.city_id);
  db.prepare('UPDATE teams SET primary_color=?,secondary_color=? WHERE id=?').run(
    '#123456',
    '#abcdef',
    'north-1',
  );
  const team = readTeamDirectory(db)
    .flatMap((league) => league.divisions)
    .flatMap((division) => division.teams)
    .find((entry) => entry.id === 'north-1');
  expect(team).toMatchObject({
    location: 'New Harbor',
    primaryColor: '#123456',
    secondaryColor: '#abcdef',
  });
  expect(team?.record).toBeUndefined();
  expect(team?.divisionPlace).toBeUndefined();
});

it('resolves a team directly and rejects mismatched leagues and seasons', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 2000, preset: 'short' });
  expect(readTeamContext(db, 'north-1')).toMatchObject({
    leagueId: 'continental',
    mode: 'constant',
    name: expect.any(String),
  });
  expect(readTeamContext(db, 'north-1', 'coastal')).toBeNull();
  expect(readTeamContext(db, 'north-1', 'continental', 999)).toBeNull();
});
