import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { managedPlayer, savePlayer } from '../rosters.ts';
import { regenerateTeamArsenals } from './arsenals.ts';

it('previews and commits the same selected arsenals with revision protection', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 98, preset: 'short' });
  const before = managedPlayer(db, 'north-1', 'north-1-p1');
  const players = [{ id: before.id, revision: before.revision }];
  const preview = regenerateTeamArsenals(db, 'north-1', { players, replace: true, preview: true });
  expect(managedPlayer(db, 'north-1', before.id)).toEqual(before);
  const committed = regenerateTeamArsenals(db, 'north-1', {
    players,
    replace: true,
    seed: preview.seed,
  });
  expect(committed.entries).toEqual(preview.entries);
  expect(managedPlayer(db, 'north-1', before.id).profile.repertoire).toEqual(
    preview.entries[0].repertoire,
  );
  expect(() =>
    regenerateTeamArsenals(db, 'north-1', { players, replace: true, seed: preview.seed }),
  ).toThrow();
});

it('preserves manual pitches and values when replacement is disabled', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 99, preset: 'short' });
  const before = managedPlayer(db, 'north-1', 'north-1-p1');
  const repertoire = [{ kind: 'slider', velocity: 84, usage: 0.9, quality: -0.7 }];
  db.prepare('UPDATE players SET player=? WHERE id=?').run(
    JSON.stringify({ ...before.profile, repertoire }),
    before.id,
  );
  const preview = regenerateTeamArsenals(db, 'north-1', {
    players: [{ id: before.id, revision: before.revision }],
    replace: false,
    preview: true,
    seed: 42,
  });
  expect(preview.entries[0].repertoire).toEqual(repertoire);
});

it('keeps unchanged legacy velocities when saving another player field', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 100, preset: 'short' });
  const before = managedPlayer(db, 'north-1', 'north-1-p1');
  const repertoire = [{ kind: 'eephus', velocity: 90 }];
  db.prepare('UPDATE players SET player=? WHERE id=?').run(
    JSON.stringify({ ...before.profile, repertoire }),
    before.id,
  );
  const current = managedPlayer(db, 'north-1', before.id);
  const updated = savePlayer(db, 'north-1', current.id, {
    revision: current.revision,
    profile: { ...current.profile, nickname: 'Test' },
  });
  expect(updated.profile.repertoire).toEqual(repertoire);
  expect(() =>
    savePlayer(db, 'north-1', current.id, {
      revision: updated.revision,
      profile: { ...updated.profile, repertoire: [{ kind: 'eephus', velocity: 91 }] },
    }),
  ).toThrow();
});
