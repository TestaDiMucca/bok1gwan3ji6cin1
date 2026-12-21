import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { newQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import { freezeQuirkContext } from './quirk-context.ts';

it('uses completed prior grades across leagues and freezes city-specific civic effects', () => {
  using db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE seasons(id TEXT,league_id TEXT,number INTEGER,started_at INTEGER,published_at INTEGER,schedule_published INTEGER);
    CREATE TABLE scouting_evaluations(player_id TEXT,season_id TEXT,grade TEXT,games INTEGER);
    CREATE TABLE season_schedule(id TEXT,calendar_season_id TEXT,phase TEXT);
    CREATE TABLE league_game_results(game_id TEXT);
    CREATE TABLE player_civic_favorites(player_id TEXT,figure_id TEXT,affinity REAL);
    CREATE TABLE civic_visits(figure_id TEXT,city_id TEXT,arrival TEXT,departure TEXT);
    CREATE TABLE civic_figures(id TEXT,gender TEXT);
    INSERT INTO seasons VALUES ('old','earth',3,10,10,1),('now','sun',1,20,20,1);
    INSERT INTO season_schedule VALUES ('g','old','regular');
    INSERT INTO league_game_results VALUES ('g');
    INSERT INTO civic_visits VALUES ('figure','city','2000-01-01',NULL);
    INSERT INTO civic_figures VALUES ('figure','F');
  `);
  const player = {
    ...exhibitionFixture.away.lineup[0],
    quirks: [
      { key: 'overconfident' as const, strength: 1 },
      { key: 'flaunter' as const, strength: 1 },
    ],
  };
  db.prepare('INSERT INTO scouting_evaluations VALUES (?,?,?,?)').run(player.id, 'old', 'A', 30);
  db.prepare('INSERT INTO player_civic_favorites VALUES (?,?,?)').run(player.id, 'figure', 6);
  const fixture = {
    ...exhibitionFixture,
    differentiation: { modifiers: true, quirks: true },
    parkContext: { ...exhibitionFixture.parkContext!, cityId: 'city' },
    away: {
      ...exhibitionFixture.away,
      lineup: [player, ...exhibitionFixture.away.lineup.slice(1)],
    },
  };
  const frozen = freezeQuirkContext(db, fixture, 'now', 'now', Date.now(), newQuirkTuning);
  expect(frozen.away.lineup[0].modifiers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ source: 'context', kind: 'cold' }),
      expect.objectContaining({ source: 'civic', kind: 'hot' }),
    ]),
  );
  db.exec('DELETE FROM league_game_results; DELETE FROM civic_visits;');
  const missing = freezeQuirkContext(db, fixture, 'now', 'now', Date.now(), newQuirkTuning);
  expect(missing.away.lineup[0].modifiers).toBeUndefined();
});

it('scales the penalty by distinct opposite-gender visitors and composure', () => {
  using db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE civic_figures(id TEXT,gender TEXT);
    CREATE TABLE civic_visits(figure_id TEXT,city_id TEXT,arrival TEXT,departure TEXT);
    CREATE TABLE player_civic_favorites(player_id TEXT,figure_id TEXT,affinity REAL);
    INSERT INTO civic_figures VALUES ('a','F'),('b','F'),('c','M');
    INSERT INTO civic_visits VALUES ('a','city','2000-01-01',NULL),('a','city','2000-01-01',NULL),
      ('b','city','2000-01-01',NULL),('c','city','2000-01-01',NULL);`);
  const player = {
    ...exhibitionFixture.away.lineup[0],
    gender: 'M' as const,
    traits: { composure: -1 },
    quirks: [{ key: 'lustful' as const, strength: 1 }],
  };
  const fixture = {
    ...exhibitionFixture,
    differentiation: { modifiers: true, quirks: true },
    parkContext: { ...exhibitionFixture.parkContext!, cityId: 'city' },
    away: {
      ...exhibitionFixture.away,
      lineup: [player, ...exhibitionFixture.away.lineup.slice(1)],
    },
  };
  const read = () =>
    freezeQuirkContext(db, fixture, 'now', 'now', Date.now(), newQuirkTuning).away.lineup[0];
  expect(read().modifiers?.[0].magnitude).toBeCloseTo(0.14);
  player.traits.composure = 1;
  expect(read().modifiers).toBeUndefined();
  player.traits.composure = -1;
  const teammate = { ...fixture.away.lineup[1], gender: 'F' as const };
  const withTeammate = {
    ...fixture,
    away: {
      ...fixture.away,
      lineup: [player, teammate, teammate, ...fixture.away.lineup.slice(2)],
    },
  };
  const result = freezeQuirkContext(db, withTeammate, 'now', 'now', Date.now(), newQuirkTuning);
  expect(result.away.lineup[0].modifiers?.[0].magnitude).toBeCloseTo(
    2 * newQuirkTuning.lustfulPerFigure + newQuirkTuning.lustfulPerTeammate,
  );
});
