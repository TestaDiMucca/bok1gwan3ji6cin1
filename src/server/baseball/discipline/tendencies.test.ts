import { expect, it } from 'vitest';
import { disciplineSchema, generateTactics, eligibleTactics } from './tendencies.ts';
import { penaltyRange, priorCases } from './cases.ts';
import { DatabaseSync } from 'node:sqlite';
import { withSignCoordinator } from '#server/baseball/league/managers/quirks';

it('generates stable role-eligible tendencies more often for low baseline players', () => {
  let low = 0,
    high = 0;
  for (let i = 0; i < 1000; i++) {
    const id = String(i);
    const a = generateTactics(id, 'batter', -1);
    const b = generateTactics(id, 'batter', 1);
    expect(a).toEqual(generateTactics(id, 'batter', -1));
    expect(a.every((key) => eligibleTactics('batter').includes(key))).toBe(true);
    low += a.length;
    high += b.length;
  }
  expect(low).toBeGreaterThan(high * 5);
  expect(
    generateTactics('pitcher', 'pitcher', -1).every((key) =>
      eligibleTactics('pitcher').includes(key),
    ),
  ).toBe(true);
});

it('scales each penalty bound and escalates by prior cases', () => {
  expect(penaltyRange('spitball', 0, 40)).toEqual([1, 3]);
  expect(penaltyRange('signStealing', 1, 162)).toEqual([30, 60]);
  expect(penaltyRange('peds', 8, 162)).toEqual([162, 162]);
  expect(penaltyRange('spitball', 2, 6)).toEqual([4, 4]);
  expect(penaltyRange('peds', 0, 1)).toEqual([1, 1]);
});

it('uses the last two ordinary career seasons even when they have no cases', () => {
  using db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE seasons(id TEXT,league_id TEXT,started_at INTEGER);
    CREATE TABLE leagues(id TEXT,competition_kind TEXT);
    CREATE TABLE stats_player_totals(season_id TEXT,player_id TEXT);
    CREATE TABLE discipline_cases(season_id TEXT,actor_kind TEXT,actor_id TEXT,tactic TEXT,game_id TEXT);
    INSERT INTO leagues VALUES('league','ordinary'),('farm','farm');
    INSERT INTO seasons VALUES('1','league',1),('2','league',2),('3','league',3),('4','league',4),('5','farm',5);
    INSERT INTO stats_player_totals VALUES('1','p'),('2','p'),('3','p'),('4','p'),('5','p');
    INSERT INTO discipline_cases VALUES('1','player','p','peds','old'),('3','player','p','peds','recent'),
      ('4','player','p','peds','current'),('4','player','p','peds','same-game');
  `);
  expect(priorCases(db, 'player', 'p', 'peds', '4', 'same-game')).toBe(2);
});

it('backfills existing manager coordination and player baselines once', () => {
  using db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE players(id TEXT PRIMARY KEY,role TEXT,player TEXT);
    CREATE TABLE managers(id TEXT PRIMARY KEY,quirks TEXT);
    INSERT INTO players VALUES('p','batter','{"battingProfile":{"contact":-1,"power":-0.5}}');`);
  const quirks = [{ key: 'careful' as const, strength: 0.8 }];
  const id = Array.from({ length: 1000 }, (_, i) => 'manager-' + i).find(
    (key) => withSignCoordinator(key, quirks)[0].key === 'signCoordinator',
  )!;
  db.prepare('INSERT INTO managers VALUES(?,?)').run(id, JSON.stringify(quirks));
  disciplineSchema(db);
  expect(
    db.prepare('SELECT baseline,version FROM discipline_tendencies WHERE player_id=?').get('p'),
  ).toEqual({ baseline: -0.75, version: 1 });
  expect(
    JSON.parse(String(db.prepare('SELECT quirks FROM managers WHERE id=?').get(id)?.quirks))[0].key,
  ).toBe('signCoordinator');
});
