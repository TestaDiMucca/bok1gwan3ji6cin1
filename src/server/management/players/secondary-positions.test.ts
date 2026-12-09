import { expect, it } from 'vitest';
import {
  generateDhTraining,
  generateSecondaryPositions,
} from '#data/generation/secondary-positions';
import { initializeLeague } from '#server/league/repository';
import { generateDraftPlayer } from '#server/seeding/players/roster';
import { openLeagueDatabase } from '#server/storage/database';
import { backfillSecondaryPositions } from './secondary-positions.ts';

const samples = Array.from({ length: 400 }, (_, index) => `draft-${index}`);

it('generates at most one secondary for drafted position players and favors familiar outfield roles over catcher versatility', () => {
  let catchers = 0;
  let outfielders = 0;
  for (const id of samples) {
    const center = generateSecondaryPositions(id, 'CF', 'left');
    const catcher = generateSecondaryPositions(id, 'C', 'right');
    const first = generateSecondaryPositions(id, '1B', 'left');
    outfielders += center.length;
    catchers += catcher.length;
    expect(center.every((position) => position === 'LF' || position === 'RF')).toBe(true);
    expect(first.every((position) => position === 'LF' || position === 'RF')).toBe(true);
    expect(catcher.length).toBeLessThanOrEqual(1);
  }
  expect(outfielders).toBeGreaterThan(240);
  expect(catchers).toBeGreaterThan(12);
  expect(catchers).toBeLessThan(70);
  const id = samples.find(
    (candidate) => generateSecondaryPositions(candidate, 'CF', 'right').length > 0,
  )!;
  expect(generateDraftPlayer({ id, seed: 42, role: 'batter', position: 'CF' })).toMatchObject({
    secondaryPositions: generateSecondaryPositions(id, 'CF', 'right'),
  });
});

it('fills legacy signed and unsigned players once while preserving saved edits, retired players and deliberate DH training', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const [signed, retired] = db
    .prepare(
      `SELECT id,team_id,player FROM roster_players WHERE
    player ->> '$.position'='CF' AND json_array_length(player, '$.secondaryPositions')=1 ORDER BY id LIMIT 2`,
    )
    .all();
  db.prepare(
    "UPDATE roster_players SET player=json_remove(player,'$.secondaryPositions') WHERE id IN (?,?)",
  ).run(signed.id, retired.id);
  db.prepare('UPDATE roster_players SET retired=1 WHERE id=?').run(retired.id);
  const [unsigned, edited, kept] = samples.filter(
    (id) => generateSecondaryPositions(id, 'CF', 'left').length > 0,
  );
  const dhCandidates = samples.map((id) => `dh-${id}`);
  const [young, explicit] = dhCandidates.filter(
    (id) => generateDhTraining(id, 22, 'left').length > 0,
  );
  const veteran = dhCandidates.find(
    (id) => id !== young && id !== explicit && generateDhTraining(id, 38, 'left').length === 0,
  )!;
  const insert = db.prepare(
    "INSERT INTO unsigned_players (id,role,revision,player) VALUES (?,'batter',?,?)",
  );
  const legacy = { position: 'CF', throws: 'left', secondaryPositions: [] };
  insert.run(unsigned, 0, JSON.stringify(legacy));
  insert.run(edited, 1, JSON.stringify(legacy));
  insert.run(kept, 0, JSON.stringify({ ...legacy, secondaryPositions: ['RF'] }));
  const dh = { position: 'DH', throws: 'left', trainedPositions: [], secondaryPositions: [] };
  insert.run(young, 0, JSON.stringify({ ...dh, age: 22 }));
  insert.run(explicit, 1, JSON.stringify({ ...dh, age: 22 }));
  insert.run(veteran, 0, JSON.stringify({ ...dh, age: 38 }));

  expect(backfillSecondaryPositions(db)).toBe(3);
  const profile = db.prepare('SELECT player,revision FROM roster_players WHERE id=?');
  expect(JSON.parse(String(profile.get(signed.id)?.player))).toEqual(
    JSON.parse(String(signed.player)),
  );
  expect(profile.get(retired.id)?.revision).toBe(0);
  expect(db.prepare('SELECT revision FROM teams WHERE id=?').get(signed.team_id)?.revision).toBe(1);
  const unsignedProfile = db.prepare(
    "SELECT player ->> '$.secondaryPositions' AS positions,revision FROM unsigned_players WHERE id=?",
  );
  expect(unsignedProfile.get(unsigned)).toMatchObject({
    positions: JSON.stringify(generateSecondaryPositions(unsigned, 'CF', 'left')),
    revision: 1,
  });
  expect(unsignedProfile.get(edited)?.positions).toBe('[]');
  expect(unsignedProfile.get(kept)?.positions).toBe('["RF"]');
  expect(unsignedProfile.get(young)?.positions).toBe(
    JSON.stringify(generateDhTraining(young, 22, 'left')),
  );
  const youngProfile = JSON.parse(
    String(db.prepare('SELECT player FROM unsigned_players WHERE id=?').get(young)?.player),
  );
  expect(youngProfile).toMatchObject({
    position: 'DH',
    trainedPositions: youngProfile.secondaryPositions,
  });
  expect(unsignedProfile.get(explicit)?.positions).toBe('[]');
  expect(unsignedProfile.get(veteran)?.positions).toBe('[]');
  expect(backfillSecondaryPositions(db)).toBe(0);
});
