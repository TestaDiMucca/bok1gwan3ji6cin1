import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/storage/database';
import { initializeLeague, readSeason } from '#server/league/repository';
import { readSeasonManager } from '#server/league/managers/assignments';
import { readManagerProfile } from '#server/league/managers/profile';
import { freezeGame } from '#server/league/analysis/freeze-game';
import { readManagedManager, saveManagedManager } from './editor.ts';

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
  const frozen = freeze();
  const saved = saveManagedManager(db, manager.id, {
    ...previous,
    name: 'Edited Manager',
    ageLines: 2,
    quirks: [{ key: 'passive', strength: 0.7 }],
  });
  expect(saved).toMatchObject({
    name: 'Edited Manager',
    ageLines: 2,
    revision: previous.revision + 1,
    quirks: [{ key: 'passive', strength: 0.7 }],
  });
  expect(readManagerProfile(db, manager.id)).toMatchObject({
    name: saved.name,
    portrait: saved.portrait,
    quirks: saved.quirks,
  });
  expect(freeze().fixture.home.managerQuirks).toEqual(saved.quirks);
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

it('freezes Careful for intentional walks without enabling other manager quirks', () => {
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
  const frozen = freezeGame(db, new Map([[season.id, season]]), fixture, 1, undefined, {
    modifiers: false,
    quirks: false,
  });
  expect(frozen.fixture.home.intentionalWalkCareful).toBe(0.7);
  expect(frozen.fixture.home.managerQuirks).toBeUndefined();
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
