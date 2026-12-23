import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague, readTeam } from './repository.ts';
import { ensureDefaultFarm } from '#server/baseball/farms/provisioning/default-farms';
import { readPlayerCard } from '#server/baseball/players/directory';
import { placeOnInjuredList } from '#server/baseball/league/workload/injured-list';

it('shows active public suspensions separately from injuries and clears served suspensions', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const game = db
    .prepare(
      "SELECT id,season_id FROM scheduled_games WHERE home_team_id='north-1' OR away_team_id='north-1' LIMIT 1",
    )
    .get()!;
  const insert =
    db.prepare(`INSERT INTO discipline_cases(id,game_id,actor_id,actor_kind,tactic,season_id,team_id,confirmed_at,games,evidence)
    VALUES(?,?,?,'player','peds',?,'north-1',1,5,'{}')`);
  const suspended = 'north-1-b1';
  const injured = 'north-1-b2';
  insert.run('s1', game.id, suspended, game.season_id);
  insert.run('s2', game.id, injured, game.season_id);
  placeOnInjuredList(db, injured, 3);
  const roster = readTeam(db, 'north-1')!;
  expect(roster.suspendedList).toEqual([
    expect.objectContaining({ id: suspended, gamesRemaining: 5 }),
  ]);
  expect(roster.injuredList?.map(({ id }) => id)).toContain(injured);
  expect(roster.injuredList?.find(({ id }) => id === injured)?.suspended).toBe(true);
  expect([...roster.lineup, ...roster.bench].map(({ id }) => id)).not.toContain(suspended);
  expect(readPlayerCard(db, suspended)?.suspended).toBe(true);
  db.prepare('UPDATE discipline_cases SET served=games WHERE id=?').run('s1');
  expect(readPlayerCard(db, suspended)?.suspended).toBeUndefined();
  expect(readTeam(db, 'north-1')?.suspendedList).toEqual([]);
});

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
