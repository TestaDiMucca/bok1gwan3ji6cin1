import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import {
  managedPlayer,
  rerollManagedPlayer,
  replacePlayer,
} from '#server/application/management/players/rosters';
import { managedTeam } from '#server/application/management/leagues/clubs';
import {
  draftPlayer,
  rerollUnsignedPlayer,
  unsignedPlayer,
} from '#server/application/management/players/player-directory';

it('rerolls the player in place, keeping position, membership, team revision and recorded stats', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 92, preset: 'short' });
  const id = 'north-1-b1';
  const original = managedPlayer(db, 'north-1', id);
  db.prepare(
    "UPDATE players SET player=json_set(player,'$.age',99,'$.firstName','Sentinel','$.name','Sentinel Name') WHERE id=?",
  ).run(id);
  const before = managedPlayer(db, 'north-1', id);
  const membership = db.prepare('SELECT * FROM player_memberships WHERE player_id=?').all(id);
  const rosterCount = db.prepare('SELECT count(*) AS count FROM players').get();
  const team = managedTeam(db, 'north-1');
  const game = db.prepare('SELECT id FROM scheduled_games ORDER BY slate,slot LIMIT 1').get()!;
  db.prepare(
    `INSERT INTO league_game_runs (game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?,'{}','{}',0,'final',9,'away',0,0,0,0,0,0)`,
  ).run(game.id);
  const box = JSON.stringify({ playerId: id, atBats: 7, hits: 3 });
  db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES (?,1,?,'{}')",
  ).run(game.id, box);
  const updated = rerollManagedPlayer(db, 'north-1', id, { revision: before.revision });
  expect(updated).toMatchObject({
    id,
    role: original.role,
    slot: original.slot,
    retired: false,
    revision: before.revision + 1,
    profile: { id, position: before.profile.position },
  });
  expect(updated.profile.age).not.toBe(99);
  expect(updated.profile.firstName).not.toBe('Sentinel');
  expect(updated.profile.portrait).not.toEqual(before.profile.portrait);
  expect(db.prepare('SELECT * FROM player_memberships WHERE player_id=?').all(id)).toEqual(
    membership,
  );
  expect(db.prepare('SELECT count(*) AS count FROM players').get()).toEqual(rosterCount);
  expect(
    db.prepare('SELECT box_score FROM league_game_results WHERE game_id=?').get(game.id)?.box_score,
  ).toBe(box);
  expect(managedTeam(db, 'north-1').revision).toBe(team.revision);
  expect(() => rerollManagedPlayer(db, 'north-1', id, { revision: before.revision })).toThrow();
  expect(managedPlayer(db, 'north-1', id)).toEqual(updated);
});

it('rerolls unsigned and retired players without changing role or retirement', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 93, preset: 'short' });
  for (const role of ['batter', 'pitcher'] as const) {
    const player = draftPlayer(db, { role });
    const updated = rerollUnsignedPlayer(db, player.id, { revision: player.revision });
    expect(updated).toMatchObject({
      id: player.id,
      role,
      revision: player.revision + 1,
      retired: false,
    });
    expect(updated.profile.id).toBe(player.id);
    expect(updated.profile.position).toBe(player.profile.position);
    expect(
      db
        .prepare('SELECT count(*) AS count FROM player_memberships WHERE player_id=?')
        .get(player.id)?.count,
    ).toBe(0);
    db.prepare('UPDATE players SET retired=1 WHERE id=?').run(player.id);
    const retired = unsignedPlayer(db, player.id);
    expect(rerollUnsignedPlayer(db, player.id, { revision: retired.revision })).toMatchObject({
      id: player.id,
      role,
      retired: true,
    });
  }
});

it('preserves identity when an older replacement request asks for generation', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 94, preset: 'short' });
  const before = managedPlayer(db, 'north-1', 'north-1-b1');
  const players = replacePlayer(db, 'north-1', before.id, {
    revision: managedTeam(db, 'north-1').revision,
    generate: true,
  });
  const after = players.find(({ id }) => id === before.id)!;
  expect(after).toMatchObject({
    id: before.id,
    slot: before.slot,
    retired: false,
    revision: before.revision + 1,
    profile: { position: before.profile.position },
  });
});
