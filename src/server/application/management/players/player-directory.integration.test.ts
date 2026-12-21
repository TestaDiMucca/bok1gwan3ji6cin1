import { expect, it } from 'vitest';
import { playerQuirkTuning } from '#data/differentiation/quirk-tuning';
import { generateQuirks } from '#simulation/differentiation/quirks';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { backfillPlayerDefaults, unsignedPlayer } from './player-directory.ts';

it('fills empty quirks using generation odds without replacing existing quirks or ratings', () => {
  using db = openLeagueDatabase();
  const ids = Array.from({ length: 200 }, (_, index) => `legacy-${index}`);
  const generated = ids.find((id) =>
    generateQuirks(0, id, 'batter', playerQuirkTuning.countWeights, ['fullTwp']).some(
      ({ key }) => key !== 'fullTwp',
    ),
  )!;
  const empty = ids.find(
    (id) => !generateQuirks(0, id, 'pitcher', playerQuirkTuning.countWeights, ['fullTwp']).length,
  )!;
  const insert = db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)');
  insert.run(
    generated,
    'batter',
    JSON.stringify({ name: 'Legacy', quirks: [], traits: { strength: 0.6 } }),
  );
  insert.run(empty, 'pitcher', JSON.stringify({ name: 'No quirk', quirks: [] }));
  insert.run(
    'edited',
    'batter',
    JSON.stringify({ name: 'Edited', quirks: [{ key: 'clutch', strength: 0.43 }] }),
  );
  backfillPlayerDefaults(db);
  expect(unsignedPlayer(db, generated).profile.quirks).toEqual(
    generateQuirks(0, generated, 'batter', playerQuirkTuning.countWeights, ['fullTwp']),
  );
  expect(unsignedPlayer(db, generated).profile.traits).toMatchObject({ strength: 0.6 });
  expect(unsignedPlayer(db, empty).profile.quirks).toEqual([]);
  expect(unsignedPlayer(db, 'edited').profile.quirks).toEqual([{ key: 'clutch', strength: 0.43 }]);
  expect(backfillPlayerDefaults(db)).toBe(0);
});

it('backfills active roster players but leaves retired players unchanged', async () => {
  const { initializeLeague } = await import('#server/baseball/league/repository');
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const rows = db.prepare('SELECT id,role,player FROM club_roster').all();
  const candidates = rows.filter(
    (row) =>
      generateQuirks(
        0,
        String(row.id),
        row.role as 'batter' | 'pitcher',
        playerQuirkTuning.countWeights,
        ['fullTwp'],
      ).length,
  );
  const [active, retired] = candidates;
  const update = db.prepare(
    "UPDATE players SET retired=?, player=json_set(json_remove(player,'$.quirkGeneration'),'$.quirks',json('[]')) WHERE id=?",
  );
  update.run(0, active.id);
  update.run(1, retired.id);
  const before = JSON.parse(
    String(db.prepare('SELECT player FROM club_roster WHERE id=?').get(active.id)?.player),
  );
  backfillPlayerDefaults(db);
  const read = (id: unknown) =>
    JSON.parse(
      String(db.prepare('SELECT player FROM club_roster WHERE id=?').get(String(id))?.player),
    );
  expect(read(active.id).quirks).toEqual(
    generateQuirks(
      0,
      String(active.id),
      active.role as 'batter' | 'pitcher',
      playerQuirkTuning.countWeights,
      ['fullTwp'],
    ),
  );
  if (before.battingProfile)
    expect(read(active.id).battingProfile).toMatchObject(before.battingProfile);
  if (before.pitchingProfile)
    expect(read(active.id).pitchingProfile).toMatchObject(before.pitchingProfile);
  expect(read(retired.id).quirks).toEqual([]);
});

it('only assigns the two-way quirk to players with a valid secondary role', () => {
  using db = openLeagueDatabase();
  const ids = Array.from({ length: 10000 }, (_, index) => `two-way-${index}`);
  const id = ids.find((value) =>
    generateQuirks(0, value, 'pitcher', playerQuirkTuning.countWeights).some(
      ({ key }) => key === 'fullTwp',
    ),
  )!;
  expect(id).toBeDefined();
  const insert = db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)');
  const valid = {
    role: 'batter',
    position: '1B',
    bats: 'right',
    penaltyScale: 1,
    battingProfile: { contact: 0 },
  };
  insert.run(id, 'pitcher', JSON.stringify({ quirks: [], twoWay: valid }));
  backfillPlayerDefaults(db);
  expect(unsignedPlayer(db, id).profile.quirks).toEqual(
    generateQuirks(0, id, 'pitcher', playerQuirkTuning.countWeights),
  );
  expect(unsignedPlayer(db, id).profile.twoWay).toEqual(valid);
  for (const invalid of [{ role: 'pitcher' }, { ...valid, battingProfile: undefined }]) {
    db.prepare(
      "UPDATE players SET player=json_set(json_remove(player,'$.quirkGeneration'),'$.quirks',json('[]'),'$.twoWay',json(?)) WHERE id=?",
    ).run(JSON.stringify(invalid), id);
    backfillPlayerDefaults(db);
    expect(unsignedPlayer(db, id).profile.quirks).toEqual(
      generateQuirks(0, id, 'pitcher', playerQuirkTuning.countWeights, ['fullTwp']),
    );
  }
});

it('exposes backfilled quirks on spectator profiles from an existing seeded world', async () => {
  const { initializeLeague } = await import('#server/baseball/league/repository');
  const { readPlayerCareer } = await import('#server/baseball/league/stats/career/career-repository');
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 2000, preset: 'short' });
  db.exec("UPDATE players SET player=json_remove(player, '$.quirks', '$.quirkGeneration')");
  backfillPlayerDefaults(db);
  const players = db
    .prepare("SELECT id,player FROM club_roster WHERE json_array_length(player,'$.quirks')>0")
    .all();
  expect(players.length).toBeGreaterThan(0);
  for (const player of players.slice(0, 5)) {
    expect(readPlayerCareer(db, String(player.id))?.quirks).toEqual(
      JSON.parse(String(player.player)).quirks,
    );
  }
});

it('reapplies changed tuning to generated quirks with their saved seed and keeps manual selections', () => {
  using db = openLeagueDatabase();
  const insert = db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)');
  const id = 'generated-repeat';
  const seed = 98765;
  const countWeights = [{ count: 1, weight: 1 }];
  const original = generateQuirks(seed, id, 'batter', countWeights, ['fullTwp']);
  insert.run(
    id,
    'batter',
    JSON.stringify({
      name: 'Generated',
      quirks: original,
      quirkGeneration: { source: 'generated', seed, quirks: original },
      traits: { strength: 0.7 },
    }),
  );
  insert.run(
    'manual',
    'batter',
    JSON.stringify({
      name: 'Manual',
      quirks: [{ key: 'clutch', strength: 0.5 }],
      quirkGeneration: { source: 'manual' },
    }),
  );
  insert.run(
    'cleared',
    'batter',
    JSON.stringify({ name: 'Cleared', quirks: [], quirkGeneration: { source: 'manual' } }),
  );
  insert.run(
    'legacy',
    'batter',
    JSON.stringify({ name: 'Legacy', quirks: [{ key: 'patient', strength: 0.8 }] }),
  );
  const weights = { ...playerQuirkTuning.weights, clutch: 0, patient: 1000 };
  const tuning = { countWeights, weights };
  backfillPlayerDefaults(db, tuning);
  expect(unsignedPlayer(db, id).profile.quirks).toEqual(
    generateQuirks(seed, id, 'batter', countWeights, ['fullTwp'], weights),
  );
  expect(unsignedPlayer(db, id).profile.traits).toMatchObject({ strength: 0.7 });
  expect(unsignedPlayer(db, 'manual').profile.quirks).toEqual([{ key: 'clutch', strength: 0.5 }]);
  expect(unsignedPlayer(db, 'cleared').profile.quirks).toEqual([]);
  expect(unsignedPlayer(db, 'legacy').profile.quirks).toEqual([{ key: 'patient', strength: 0.8 }]);
  expect(backfillPlayerDefaults(db, tuning)).toBe(0);
  backfillPlayerDefaults(db, { ...tuning, countWeights: [{ count: 0, weight: 1 }] });
  expect(unsignedPlayer(db, id).profile.quirks).toEqual([]);
  expect(unsignedPlayer(db, 'manual').profile.quirks).toEqual([{ key: 'clutch', strength: 0.5 }]);
});

it('keeps family-first origin names when re-rolling a player', async () => {
  const { initializeLeague } = await import('#server/baseball/league/repository');
  const { managedTeam } = await import('#server/application/management/leagues/clubs');
  const { replacePlayer } = await import('./rosters.ts');
  const { generationLocales } = await import('#models/generation-locales');
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  db.exec('UPDATE world_settings SET abroad_share=0');
  const weights = {
    version: 1,
    weights: Object.fromEntries(
      generationLocales.map((locale) => [locale, locale === 'yue-HK' ? 1 : 0]),
    ),
  };
  db.prepare('UPDATE world_cities SET locale_weights=?').run(JSON.stringify(weights));
  const players = replacePlayer(db, 'north-1', 'north-1-b1', {
    revision: managedTeam(db, 'north-1').revision,
    generate: true,
  });
  const next = players.find(
    (player) => player.role === 'batter' && player.slot === 1 && !player.retired,
  )!;
  expect(next.id).toBe('north-1-b1');
  expect(next.profile.locale).toBe('yue-HK');
  expect(next.profile.birthplace).toMatchObject({ kind: 'city' });
  expect(next.profile.name).toBe(`${next.profile.lastName} ${next.profile.firstName}`);
});
