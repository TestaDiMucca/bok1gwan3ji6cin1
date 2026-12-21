import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import {
  managedPlayer,
  managedPlayers,
  rerollManagedPlayerAbilities,
  rerollManagedTeamAbilities,
} from '../rosters.ts';
import { managedTeam } from '#server/application/management/leagues/clubs';
import { draftPlayer, rerollUnsignedPlayerAbilities, unsignedPlayer } from '../player-directory.ts';

it('rerolls managed-player abilities without changing identity, membership, or game history', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 98, preset: 'short' });
  const id = 'north-1-b1';
  const original = managedPlayer(db, 'north-1', id);
  const portrait = { preserved: true };
  const profile = {
    ...original.profile,
    name: 'Sentinel Player',
    firstName: 'Sentinel',
    lastName: 'Player',
    portrait,
  };
  db.prepare('UPDATE players SET player=? WHERE id=?').run(JSON.stringify(profile), id);
  const before = managedPlayer(db, 'north-1', id);
  const membership = db.prepare('SELECT * FROM player_memberships WHERE player_id=?').all(id);
  const teamRevision = managedTeam(db, 'north-1').revision;
  const game = db.prepare('SELECT id FROM scheduled_games ORDER BY slate,slot LIMIT 1').get()!;
  db.prepare(
    `INSERT INTO league_game_runs (game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?,'{}','{}',0,'final',9,'away',0,0,0,0,0,0)`,
  ).run(game.id);
  const box = JSON.stringify({ playerId: id, atBats: 7, hits: 3 });
  db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES (?,1,?,'{}')",
  ).run(game.id, box);

  const updated = rerollManagedPlayerAbilities(db, 'north-1', id, {
    revision: before.revision,
  });
  expect(updated).toMatchObject({
    id,
    role: before.role,
    slot: before.slot,
    revision: before.revision + 1,
    profile: {
      name: 'Sentinel Player',
      firstName: 'Sentinel',
      lastName: 'Player',
      portrait,
      position: before.profile.position,
      traits: expect.any(Object),
      quirkGeneration: { source: 'generated' },
    },
  });
  expect(db.prepare('SELECT * FROM player_memberships WHERE player_id=?').all(id)).toEqual(
    membership,
  );
  expect(
    db.prepare('SELECT box_score FROM league_game_results WHERE game_id=?').get(game.id)?.box_score,
  ).toBe(box);
  expect(managedTeam(db, 'north-1').revision).toBe(teamRevision);
  expect(updated.profile.quirkGeneration).not.toEqual(before.profile.quirkGeneration);
  expect(() =>
    rerollManagedPlayerAbilities(db, 'north-1', id, { revision: before.revision }),
  ).toThrow();
});

it('rerolls unsigned-player abilities while keeping their name and portrait', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 99, preset: 'short' });
  const drafted = draftPlayer(db, { role: 'batter' });
  const sentinel = {
    ...drafted.profile,
    name: 'Unsigned Sentinel',
    portrait: { preserved: true },
  };
  db.prepare('UPDATE players SET player=? WHERE id=?').run(JSON.stringify(sentinel), drafted.id);
  const before = unsignedPlayer(db, drafted.id);
  const updated = rerollUnsignedPlayerAbilities(db, drafted.id, {
    revision: before.revision,
  });
  expect(updated).toMatchObject({
    id: drafted.id,
    role: 'batter',
    revision: before.revision + 1,
    profile: {
      name: 'Unsigned Sentinel',
      portrait: { preserved: true },
      position: before.profile.position,
      traits: expect.any(Object),
    },
  });
});

it('rerolls every active team player while leaving retired players and team identity unchanged', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 100, preset: 'short' });
  const teamId = 'north-1';
  const roster = managedPlayers(db, teamId);
  const retired = roster.find(({ role, slot }) => role === 'batter' && slot > 9)!;
  db.prepare('UPDATE players SET retired=1 WHERE id=?').run(retired.id);
  const before = managedPlayers(db, teamId);
  const active = before.filter(({ retired: isRetired }) => !isRetired);
  const revision = managedTeam(db, teamId).revision;
  const sentinel = active[0];
  db.prepare('UPDATE players SET player=? WHERE id=?').run(
    JSON.stringify({
      ...sentinel.profile,
      name: 'Team Sentinel',
      portrait: { preserved: true },
    }),
    sentinel.id,
  );

  const updated = rerollManagedTeamAbilities(db, teamId, { revision });

  expect(updated).toHaveLength(before.length);
  expect(updated.find(({ id }) => id === retired.id)).toMatchObject({
    revision: retired.revision,
    retired: true,
  });
  for (const player of active) {
    const rerolled = updated.find(({ id }) => id === player.id)!;
    expect(rerolled.revision).toBe(player.revision + 1);
    expect(rerolled.profile.traits).toEqual(expect.any(Object));
    if (player.profile.position !== undefined)
      expect(rerolled.profile.position).toBe(player.profile.position);
  }
  expect(updated.find(({ id }) => id === sentinel.id)?.profile).toMatchObject({
    name: 'Team Sentinel',
    portrait: { preserved: true },
  });
  expect(managedTeam(db, teamId).revision).toBe(revision);
  expect(() => rerollManagedTeamAbilities(db, teamId, { revision: revision + 1 })).toThrow();
});
