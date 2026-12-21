import { expect, it } from 'vitest';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { modifierEffect } from '#simulation/differentiation/runtime';
import { battingOrder } from '#simulation/rules/assignments';
import type { Player } from '#models/exhibition';
import { civicDay } from './calendar.ts';

it('freezes the strongest civic boost for each local favorite who starts', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const season = readSeason(db)!;
  const fixture = db
    .prepare(
      `SELECT id, slate, season_id AS seasonId, away_season_id AS awaySeasonId,
         home_team_id AS homeId, away_team_id AS awayId, scheduled_at AS scheduledAt, phase
       FROM scheduled_games ORDER BY slate, slot LIMIT 1`,
    )
    .get() as unknown as Parameters<typeof freezeGame>[2] & { slate: number };
  const seasons = new Map([[season.id, season]]);
  const now = Date.UTC(2026, 6, 1, 12);
  const day = civicDay(now);
  const freeze = (modifiers = true) =>
    freezeGame(db, seasons, fixture, fixture.slate, undefined, { modifiers, quirks: false }, now);
  const neutral = freeze();
  const { away, home, parkContext, differentiationPolicy } = neutral.fixture;
  const city = parkContext!.cityId;
  const remote = String(
    db.prepare('SELECT id FROM world_cities WHERE id<>? ORDER BY id LIMIT 1').get(city)!.id,
  );
  const hitter = away.lineup[0];
  const bench = away.available!.bench[0];
  const pitcher = home.startingPitcher;
  const mediumHitter = home.lineup[0];
  const excluded = away.startingPitcher;
  const boundaryStarters = battingOrder(away)
    .filter((player) => player !== null)
    .slice(1, 5);

  const civic = (id: string, location: string, influence: number, players: readonly Player[]) => {
    db.prepare(
      `INSERT INTO civic_figures(id,name,gender,hometown_id,interests,portrait,next_day,influence)
       VALUES(?,?,'F',?,'[]','{}',?,?)`,
    ).run(id, id, location, day, influence);
    db.prepare('INSERT INTO civic_visits(figure_id,arrival,city_id) VALUES(?,?,?)').run(
      id,
      day,
      location,
    );
    const favorite = db.prepare(
      'INSERT INTO civic_favorites(figure_id,player_id,position) VALUES(?,?,?)',
    );
    players.forEach((player, index) => favorite.run(id, player.id, index + 1));
  };
  civic('local-low', city, 1, [hitter, pitcher]);
  civic('local-high', city, 100, [hitter, bench]);
  civic('local-medium', city, 50, [mediumHitter]);
  civic('local-low-ceiling', city, 33, [boundaryStarters[0]!]);
  civic('local-medium-floor', city, 34, [boundaryStarters[1]!]);
  civic('local-medium-ceiling', city, 66, [boundaryStarters[2]!]);
  civic('local-high-floor', city, 67, [boundaryStarters[3]!]);
  civic('away-high', remote, 100, [excluded]);

  const frozen = freeze();
  const hotHitter = frozen.fixture.away.lineup.find(({ id }) => id === hitter.id)!;
  const lowPitcher = frozen.fixture.home.startingPitcher;
  const medium = frozen.fixture.home.lineup.find(({ id }) => id === mediumHitter.id)!;
  const civicModifiers = (player: Player) =>
    player.modifiers?.filter(({ source }) => source === 'civic') ?? [];
  const boundaryModifiers = boundaryStarters.map(
    ({ id }) => civicModifiers(frozen.fixture.away.lineup.find((player) => player.id === id)!)[0]!,
  );
  expect(civicModifiers(hotHitter)).toEqual([
    {
      source: 'civic',
      civicSupporter: 'local-high',
      kind: 'hot',
      magnitude: 0.12,
      remainingInnings: 5,
    },
  ]);
  expect(civicModifiers(lowPitcher)).toEqual([
    {
      source: 'civic',
      civicSupporter: 'local-low',
      kind: 'hot',
      magnitude: 0.02,
      remainingInnings: 3,
    },
  ]);
  expect(civicModifiers(medium)).toHaveLength(1);
  expect(civicModifiers(medium)[0].remainingInnings).toBe(4);
  expect(civicModifiers(medium)[0].magnitude).toBeCloseTo(0.062121, 5);
  expect(boundaryModifiers.map(({ remainingInnings }) => remainingInnings)).toEqual([3, 4, 4, 5]);
  expect(boundaryModifiers[0]!.magnitude).toBeCloseTo(0.039394, 5);
  expect(boundaryModifiers[1]!.magnitude).toBeCloseTo(0.05, 5);
  expect(boundaryModifiers[2]!.magnitude).toBeCloseTo(0.074242, 5);
  expect(boundaryModifiers[3]!.magnitude).toBeCloseTo(0.09, 5);
  expect(civicModifiers(frozen.fixture.away.startingPitcher)).toEqual([]);
  expect(civicModifiers(frozen.fixture.away.available!.bench[0])).toEqual([]);
  expect(civicModifiers(freeze(false).fixture.home.startingPitcher)).toEqual([]);
  expect(frozen.analysis).toEqual(neutral.analysis);

  const form = (player: Player, inning: number) =>
    modifierEffect(
      { ...player, modifiers: civicModifiers(player) },
      { ...home, modifiers: [] },
      inning,
      differentiationPolicy!,
    ).form;
  expect(form(hotHitter, 5.5)).toBe(0.12);
  expect(form(hotHitter, 6)).toBe(0);
  expect(form(lowPitcher, 3.5)).toBe(0.02);
  expect(form(lowPitcher, 4)).toBe(0);
  expect(form(medium, 4.5)).toBeGreaterThan(0);
  expect(form(medium, 5)).toBe(0);

  const saved = JSON.stringify(frozen);
  db.prepare("UPDATE civic_figures SET name='New name' WHERE id='local-high'").run();
  db.prepare('UPDATE civic_visits SET departure=? WHERE city_id=?').run(day, city);
  expect(civicModifiers(freeze().fixture.home.startingPitcher)).toEqual([]);
  const original = createPlayback(frozen);
  const restored = createPlayback(JSON.parse(saved));
  const visibleHitter = restored.snapshot().away.lineup.find(({ id }) => id === hitter.id)!;
  expect(visibleHitter.civicBoost).toEqual({ supporter: 'local-high', throughInning: 5 });
  expect(visibleHitter.modifiers).toBeUndefined();
  original.advance();
  restored.advance();
  expect(restored.snapshot()).toEqual(original.snapshot());
});
