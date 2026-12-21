import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';
import { readManagerProfile } from '#server/baseball/league/managers/profile';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { readManagedManager, saveManagedManager } from './editor.ts';
import { smallBallerTuning } from '#data/simulation/managers/personalities';
import { randomFor } from '#helpers/generation/selection';
import {
  generatedNonPlayerPortrait,
  validatedNonPlayerPortrait,
} from '#server/application/management/portraits';

it('saves male extension hairstyles and rejects them for the female pool', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 31, preset: 'short' });
  const id = String(db.prepare('SELECT id FROM managers LIMIT 1').get()!.id);
  const manager = readManagedManager(db, id);
  const portrait = { ...generatedNonPlayerPortrait(id, 'm'), hair: 'combover' };
  const saved = saveManagedManager(db, id, { ...manager, portrait });
  expect(saved.portrait).toMatchObject({ pool: 'm', hair: 'combover' });
  expect(() =>
    validatedNonPlayerPortrait({ ...generatedNonPlayerPortrait(id, 'f'), hair: 'combover' }),
  ).toThrow('portrait hair');
});

it('saves each female extension hairstyle and rejects it for the male pool', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 31, preset: 'short' });
  const id = String(db.prepare('SELECT id FROM managers LIMIT 1').get()!.id);
  let manager = readManagedManager(db, id);
  const base = generatedNonPlayerPortrait(id, 'f');
  for (const hair of ['dixie', 'double-bob', 'bun']) {
    manager = saveManagedManager(db, id, { ...manager, portrait: { ...base, hair } });
    expect(manager.portrait).toMatchObject({ pool: 'f', hair });
    expect(() =>
      validatedNonPlayerPortrait({ ...generatedNonPlayerPortrait(id, 'm'), hair }),
    ).toThrow('portrait hair');
  }
});

it('saves manager identity, portrait and personalities with revision protection and future-freeze behavior', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 31, preset: 'short' });
  const season = readSeason(db)!;
  const fixture = db
    .prepare(
      `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,away_team_id AS awayId,home_team_id AS homeId,
    scheduled_at AS scheduledAt,phase FROM scheduled_games ORDER BY slate,slot LIMIT 1`,
    )
    .get() as unknown as Parameters<typeof freezeGame>[2];
  const manager = readSeasonManager(db, season.id, fixture.homeId)!;
  const previous = readManagedManager(db, manager.id);
  const freeze = () =>
    freezeGame(db, new Map([[season.id, season]]), fixture, 1, 'differentiation-v1');
  const freezeV16 = () =>
    freezeGame(db, new Map([[season.id, season]]), fixture, 1, 'standard-v16', {
      modifiers: false,
      quirks: true,
    });
  const frozen = freeze();
  const saved = saveManagedManager(db, manager.id, {
    ...previous,
    name: 'Edited Manager',
    ageLines: 2,
    quirks: [
      { key: 'passive', strength: 0.7 },
      { key: 'smallBaller', strength: 0.7 },
    ],
  });
  expect(saved).toMatchObject({
    name: 'Edited Manager',
    ageLines: 2,
    revision: previous.revision + 1,
    quirks: [
      { key: 'passive', strength: 0.7 },
      { key: 'smallBaller', strength: 0.7 },
    ],
  });
  expect(readManagerProfile(db, manager.id)).toMatchObject({
    name: saved.name,
    portrait: saved.portrait,
    quirks: saved.quirks,
  });
  expect(freeze().fixture.home.managerQuirks).toEqual(saved.quirks);
  expect(freeze().fixture.home.managerQuirkTuning).toBeUndefined();
  expect(freezeV16().fixture.home.managerQuirkTuning).toEqual(smallBallerTuning);
  expect(frozen.fixture.home.managerQuirks).toEqual(previous.quirks);
  expect(() => saveManagedManager(db, manager.id, previous)).toThrow('changed');
});

it('rejects conflicting or malformed manager personalities and keeps the last valid record', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 31, preset: 'short' });
  const { id } = db.prepare('SELECT id FROM managers LIMIT 1').get()!;
  const manager = readManagedManager(db, String(id));
  expect(() =>
    saveManagedManager(db, manager.id, {
      ...manager,
      quirks: [
        { key: 'careful', strength: 1 },
        { key: 'risky', strength: 1 },
      ],
    }),
  ).toThrow('cannot be combined');
  expect(() =>
    saveManagedManager(db, manager.id, { ...manager, quirks: [{ key: 'passive', strength: NaN }] }),
  ).toThrow('strength');
  expect(readManagedManager(db, manager.id)).toEqual(manager);
});

it('saves every age overlay and rejects unsupported values', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 31, preset: 'short' });
  const id = String(db.prepare('SELECT id FROM managers LIMIT 1').get()!.id);
  for (const ageLines of [0, 1, 2, 3, 4, 5]) {
    const manager = readManagedManager(db, id);
    expect(saveManagedManager(db, id, { ...manager, ageLines }).ageLines).toBe(ageLines);
  }
  const manager = readManagedManager(db, id);
  for (const ageLines of [-1, 6, '3', null]) {
    expect(() => saveManagedManager(db, id, { ...manager, ageLines })).toThrow('age overlay');
  }
});

it('freezes Careful intentional walks only when manager quirks are enabled', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 31, preset: 'short' });
  const season = readSeason(db)!;
  const fixture = db
    .prepare(
      `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,
    away_team_id AS awayId,home_team_id AS homeId,scheduled_at AS scheduledAt,phase
    FROM scheduled_games ORDER BY slate,slot LIMIT 1`,
    )
    .get() as unknown as Parameters<typeof freezeGame>[2];
  const manager = readSeasonManager(db, season.id, fixture.homeId)!;
  const previous = readManagedManager(db, manager.id);
  saveManagedManager(db, manager.id, { ...previous, quirks: [{ key: 'careful', strength: 0.7 }] });
  const enabled = freezeGame(db, new Map([[season.id, season]]), fixture, 1, undefined, {
    modifiers: false,
    quirks: true,
  });
  const disabled = freezeGame(db, new Map([[season.id, season]]), fixture, 1, undefined, {
    modifiers: false,
    quirks: false,
  });
  expect(enabled.fixture.home.intentionalWalkCareful).toBe(0.7);
  expect(disabled.fixture.home.intentionalWalkCareful).toBeUndefined();
  expect(disabled.fixture.home.managerQuirks).toBeUndefined();
});

it('freezes the V16 Wildcard modifier rate and honors the quirks switch', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 39, preset: 'short' });
  const season = readSeason(db)!;
  const fixture = db
    .prepare(
      `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,away_team_id AS awayId,home_team_id AS homeId,
    scheduled_at AS scheduledAt,phase FROM scheduled_games ORDER BY slate,slot LIMIT 1`,
    )
    .get() as unknown as Parameters<typeof freezeGame>[2];
  const seededSeason = Array.from({ length: 10000 }, (_, seed) => ({ ...season, seed })).find(
    ({ seed }) => {
      const gameSeed = Math.floor(randomFor(seed, fixture.id)() * 2 ** 32);
      const draw = randomFor(gameSeed, 'game-modifier/gate')();
      return draw >= 0.1 && draw < 0.12;
    },
  )!;
  const seasons = new Map([[season.id, seededSeason]]);
  for (const teamId of [fixture.awayId, fixture.homeId]) {
    const assigned = readSeasonManager(db, season.id, teamId)!;
    const manager = readManagedManager(db, assigned.id);
    saveManagedManager(db, assigned.id, { ...manager, quirks: [] });
  }
  const freeze = (quirks: boolean) =>
    freezeGame(db, seasons, fixture, 1, 'standard-v16', {
      modifiers: true,
      quirks,
    });
  expect(freeze(true).fixture.gameModifier).toBeUndefined();

  const homeManager = readSeasonManager(db, season.id, fixture.homeId)!;
  const currentHome = readManagedManager(db, homeManager.id);
  saveManagedManager(db, homeManager.id, {
    ...currentHome,
    quirks: [{ key: 'wildcard', strength: 1 }],
  });
  const singleWildcard = freeze(true);
  expect(singleWildcard.fixture.gameModifier).toBeDefined();
  expect(freeze(false).fixture.gameModifier).toBeUndefined();
  expect(freeze(false).fixture.home.managerQuirks).toBeUndefined();

  const awayManager = readSeasonManager(db, season.id, fixture.awayId)!;
  const currentAway = readManagedManager(db, awayManager.id);
  saveManagedManager(db, awayManager.id, {
    ...currentAway,
    quirks: [{ key: 'wildcard', strength: 1 }],
  });
  expect(freeze(true).fixture.gameModifier).toEqual(singleWildcard.fixture.gameModifier);
});

it('persists all five traits with neutral zero and rejects invalid ratings without changing identity', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const id = String(db.prepare('SELECT id FROM managers LIMIT 1').get()!.id);
  const manager = readManagedManager(db, id);
  expect(Object.keys(manager.traits!)).toHaveLength(5);
  const traits = {
    evaluation: 0,
    tactics: 1,
    staffManagement: -1,
    adaptability: 0.25,
    leadership: -0.25,
  };
  const saved = saveManagedManager(db, id, { ...manager, traits });
  expect(readManagedManager(db, id).traits).toEqual(traits);
  expect(readManagerProfile(db, id)?.traits).toEqual(traits);
  expect(() =>
    saveManagedManager(db, id, { ...saved, traits: { ...traits, evaluation: NaN } }),
  ).toThrow('finite');
  expect(readManagedManager(db, id)).toEqual(saved);
});
