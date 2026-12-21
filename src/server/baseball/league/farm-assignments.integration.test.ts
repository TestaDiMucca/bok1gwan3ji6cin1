import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague, readTeam } from './repository.ts';
import { ensureDefaultFarm } from '#server/baseball/farms/provisioning/default-farms';

it('shows only public active farm assignments on the parent roster', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  inTransaction(db, () => ensureDefaultFarm(db, 'north-1', Date.now()));
  const farm = String(
    db
      .prepare('SELECT farm_team_id FROM club_farm_links WHERE parent_team_id=? AND active=1')
      .get('north-1')!.farm_team_id,
  );
  const profile = db.prepare("SELECT player FROM players WHERE role='batter' LIMIT 1").get()!
    .player;
  const insert = db.prepare(
    "INSERT INTO players(id,role,player,public_known) VALUES(?,'batter',json_set(?,'$.id',?),?)",
  );
  const member = db.prepare(
    "INSERT INTO player_memberships(player_id,team_id,role,slot) VALUES(?,?,'batter',?)",
  );
  insert.run('known-farm', profile, 'known-farm', 1);
  insert.run('hidden-farm', profile, 'hidden-farm', 0);
  member.run('known-farm', farm, 100);
  member.run('hidden-farm', farm, 101);
  insert.run('injured-farm', profile, 'injured-farm', 1);
  member.run('injured-farm', farm, 102);
  const injury = db.prepare(
    'INSERT INTO player_injuries(club_id,player_id,after_completed,games_out) VALUES(?,?,0,5)',
  );
  injury.run(farm, 'injured-farm');
  injury.run(farm, 'hidden-farm');
  const roster = readTeam(db, 'north-1')!;
  expect(roster.farmAssignments?.map(({ player }) => player.id)).not.toContain('injured-farm');
  expect(roster.injuredList).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: 'injured-farm', gamesRemaining: 5 })]),
  );
  expect(roster.injuredList?.map(({ id }) => id)).not.toContain('hidden-farm');
  expect(readTeam(db, 'north-1')?.farmAssignments?.map(({ player }) => player.id)).toContain(
    'known-farm',
  );
  expect(readTeam(db, 'north-1')?.farmAssignments?.map(({ player }) => player.id)).not.toContain(
    'hidden-farm',
  );
  expect(readTeam(db, 'north-2')?.farmAssignments?.map(({ player }) => player.id)).not.toContain(
    'known-farm',
  );
  db.prepare('UPDATE player_memberships SET ended_at=1 WHERE player_id=?').run('known-farm');
  expect(readTeam(db, 'north-1')?.farmAssignments?.map(({ player }) => player.id)).not.toContain(
    'known-farm',
  );
});
