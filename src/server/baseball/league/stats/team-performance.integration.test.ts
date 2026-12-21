import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readTeam } from '#server/baseball/league/repository';
import { readTeamPerformance } from './team-performance.ts';

it('reads cached seasons, qualifies leaders and hides farm player identities', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const team = 'north-1';
  const division = db
    .prepare("SELECT division_id FROM season_clubs WHERE season_id='continental-1' AND team_id=?")
    .get(team)!;
  const other = db
    .prepare(
      "SELECT team_id FROM season_clubs WHERE season_id='continental-1' AND division_id=? AND team_id<>? LIMIT 1",
    )
    .get(division.division_id, team)!;
  const people = db
    .prepare(
      'SELECT player_id,role FROM player_memberships WHERE team_id=? AND ended_at IS NULL ORDER BY slot',
    )
    .all(team);
  const batter = people.find((p) => p.role === 'batter')!;
  const pitcher = people.find((p) => p.role === 'pitcher')!;
  const farm = db
    .prepare('SELECT farm_team_id FROM club_farm_links WHERE parent_team_id=? AND active=1')
    .get(team)!;
  const insertTeam = db.prepare(
    "INSERT INTO stats_team_totals VALUES('continental-1','regular',?,10,?,?, '{}','{}')",
  );
  insertTeam.run(
    team,
    '{"g":10,"hr":12,"ab":300,"h":80,"bb":20,"tb":130,"pa":320,"hbp":0,"sf":0}',
    '{"g":10,"outs":270,"h":75,"bb":25,"er":30,"w":6,"l":4}',
  );
  insertTeam.run(String(other.team_id), '{"g":10,"hr":3}', '{"g":10,"w":8,"l":2}');
  insertTeam.run(String(farm.farm_team_id), '{"g":10,"hr":3}', '{"g":10,"w":8,"l":2}');
  const form = db.prepare("INSERT INTO stats_team_form VALUES('continental-1',?,?,?,?,?,?,?,?,?)");
  form.run(team, 6, 4, 6, 4, 1, 2, 8, 30);
  form.run(other.team_id, 8, 2, 8, 2, 1, 3, 15, 25);
  const insertPlayer = db.prepare(
    "INSERT INTO stats_player_totals VALUES('continental-1','regular',?,?,?,?,?,?)",
  );
  insertPlayer.run(
    team,
    batter.player_id,
    '{"g":10,"pa":31,"ab":27,"h":9,"hr":4,"tb":22,"bb":4,"hbp":0,"sf":0}',
    '{}',
    '{}',
    '{}',
  );
  insertPlayer.run(
    team,
    pitcher.player_id,
    '{}',
    '{"g":4,"outs":30,"h":6,"bb":2,"er":3,"w":2}',
    '{}',
    '{}',
  );
  db.exec(
    "INSERT INTO players(id,role,player,public_known) VALUES('hidden-farm','batter','{\"name\":\"Hidden Farm Player\"}',0)",
  );
  insertPlayer.run(
    String(farm.farm_team_id),
    'hidden-farm',
    '{"g":10,"pa":40,"ab":40,"h":20,"hr":12}',
    '{}',
    '{}',
    '{}',
  );
  db.prepare("INSERT INTO stats_current_hitting VALUES(?,'regular',?,5)").run(
    'continental',
    batter.player_id,
  );
  db.exec('UPDATE stats_hitting_backfill SET ready=1 WHERE singleton=1');
  const extra = db.prepare(
    "INSERT INTO stats_current_extra_streaks VALUES('continental','regular',?,?,?)",
  );
  extra.run(batter.player_id, 'reaching', 7);
  extra.run(pitcher.player_id, 'scoreless', 13);
  extra.run(pitcher.player_id, 'quality', 3);
  db.exec('UPDATE stats_extra_streak_backfill SET ready=1 WHERE singleton=1');

  const result = readTeamPerformance(db, team, 'continental')!;
  expect(result.current).toMatchObject({ wins: 6, losses: 4, place: 2, tied: false });
  expect(readTeam(db, team, 'continental')?.seasonStanding).toEqual(result.current);
  expect(result.seasons[0]).toMatchObject({
    homeRuns: 12,
    average: 80 / 300,
    era: 3,
    whip: 100 / 90,
    form: { wins: 6 },
  });
  expect(result.seasons[0].ranks).toMatchObject({
    homeRuns: { place: 1, tied: false },
    percentage: { place: 2, tied: false },
    era: { place: 1, tied: false },
  });
  expect(result.seasons[0].ranks.average).toEqual({ place: 1, tied: false });
  db.prepare(
    "UPDATE stats_team_totals SET batting=json_set(batting,'$.hr',12) WHERE season_id='continental-1' AND team_id=?",
  ).run(other.team_id);
  expect(readTeamPerformance(db, team, 'continental')!.seasons[0].ranks.homeRuns).toEqual({
    place: 1,
    tied: true,
  });
  expect(result.leaders.map((l) => l.metric)).toEqual([
    'homeRuns',
    'hits',
    'ops',
    'era',
    'whip',
    'wins',
  ]);
  expect(result.hittingStreaks).toMatchObject([{ id: batter.player_id, games: 5 }]);
  expect(result.extraStreaksReady).toBe(true);
  expect(result.reachingStreaks).toMatchObject([{ id: batter.player_id, games: 7 }]);
  expect(result.scorelessStreaks).toMatchObject([{ id: pitcher.player_id, outs: 13 }]);
  expect(result.qualityStartStreaks).toMatchObject([{ id: pitcher.player_id, starts: 3 }]);
  expect(result.reachingStreaks[0].batting).toBeDefined();
  expect(result.scorelessStreaks[0].pitching).toBeDefined();
  expect(result.farm).toMatchObject({ wins: 8, losses: 2, homeRuns: 3 });
  expect(JSON.stringify(result)).not.toContain('Hidden Farm Player');
  expect(readTeamPerformance(db, team, 'coastal')).toBeNull();

  db.prepare(
    "UPDATE stats_player_totals SET batting=json_set(batting,'$.pa',30) WHERE player_id=?",
  ).run(batter.player_id);
  expect(readTeamPerformance(db, team, 'continental')!.leaders.map((l) => l.metric)).toEqual([
    'era',
    'whip',
    'wins',
  ]);
});
