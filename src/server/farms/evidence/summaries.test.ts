import { expect, it } from 'vitest';
import { initializeLeague } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';
import { readFarmPlayerPeriods, readPrivateFarmPerformance } from './summaries.ts';

it('freezes latest bounded farm performance and respects its year cutoff', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 903, preset: 'short' });
  const season = db
    .prepare(
      "SELECT id,number FROM seasons WHERE league_id='continental' ORDER BY number DESC LIMIT 1",
    )
    .get() as { id: string; number: number };
  const team = String(db.prepare("SELECT id FROM teams WHERE id='north-1'").get()!.id);
  const candidate = String(
    db
      .prepare(
        "SELECT player_id AS id FROM player_memberships WHERE team_id=? AND role='batter' AND ended_at IS NULL ORDER BY slot LIMIT 1",
      )
      .get(team)!.id,
  );
  const comparison = String(
    db
      .prepare(
        "SELECT player_id AS id FROM player_memberships WHERE team_id=? AND role='batter' AND ended_at IS NULL AND player_id<>? ORDER BY slot LIMIT 1",
      )
      .get(team, candidate)!.id,
  );
  db.exec(
    "UPDATE leagues SET competition_kind='farm',classification='earth' WHERE id='continental'",
  );
  db.prepare("UPDATE seasons SET classification='earth' WHERE id=?").run(season.id);
  const insert = db.prepare(
    `INSERT INTO stats_player_totals(season_id,phase,team_id,player_id,batting,pitching,batting_missing,pitching_missing)
     VALUES(?,'regular',?,?,?,'{}','{}','{}')`,
  );
  insert.run(
    season.id,
    team,
    candidate,
    JSON.stringify({ pa: 200, ab: 180, h: 70, bb: 15, hbp: 2, sf: 3, tb: 130 }),
  );
  insert.run(
    season.id,
    team,
    comparison,
    JSON.stringify({ pa: 200, ab: 180, h: 40, bb: 5, hbp: 0, sf: 3, tb: 55 }),
  );

  const evidence = readPrivateFarmPerformance(db, [candidate], season.number).get(candidate);
  expect(evidence).toMatchObject({
    role: 'batter',
    classification: 'earth',
    year: season.number,
    sample: 200,
  });
  expect(evidence?.valueAboveAverage).toBeGreaterThan(0);
  expect(readFarmPlayerPeriods(db, candidate)).toHaveLength(1);
  expect(readPrivateFarmPerformance(db, [candidate], season.number - 1).get(candidate)).toBeNull();
  expect(() =>
    readPrivateFarmPerformance(
      db,
      Array.from({ length: 257 }, (_, index) => `private-${index}`),
      season.number,
    ),
  ).toThrow('Invalid private farm evidence request.');
});
