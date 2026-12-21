import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { managedTeam } from '#server/application/management/leagues/clubs';
import { draftPlayer } from './player-directory.ts';
import { addSetupPlayer } from './team-setup.ts';

it('adds generated and unsigned reserves without replacing starters or permanent people', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 12, preset: 'short' });
  const team = managedTeam(db, 'north-1');
  const before = db
    .prepare(
      'SELECT player_id,slot FROM player_memberships WHERE team_id=? AND ended_at IS NULL ORDER BY player_id',
    )
    .all(team.id);
  const unsigned = draftPlayer(db, { role: 'batter', firstName: 'Unsigned', lastName: 'Person' });
  const profile = db.prepare('SELECT player FROM players WHERE id=?').get(unsigned.id);
  addSetupPlayer(db, team.id, {
    revision: team.revision,
    playerId: unsigned.id,
    playerRevision: unsigned.revision,
  });
  expect(db.prepare('SELECT player FROM players WHERE id=?').get(unsigned.id)).toEqual(profile);
  expect(
    db
      .prepare(
        "SELECT team_id,salary,seasons FROM player_contracts WHERE player_id=? AND status='active'",
      )
      .get(unsigned.id),
  ).toMatchObject({ team_id: team.id, salary: 5, seasons: 1 });
  expect(
    Number(db.prepare('SELECT slot FROM club_roster WHERE id=?').get(unsigned.id)?.slot),
  ).toBeGreaterThan(9);
  const created = addSetupPlayer(db, team.id, {
    revision: managedTeam(db, team.id).revision,
    role: 'pitcher',
    firstName: 'New',
    lastName: 'Arm',
  });
  expect(
    Number(db.prepare('SELECT slot FROM club_roster WHERE id=?').get(created.id)?.slot),
  ).toBeGreaterThan(5);
  expect(
    db
      .prepare(
        'SELECT player_id,slot FROM player_memberships WHERE team_id=? AND ended_at IS NULL AND player_id NOT IN (?,?) ORDER BY player_id',
      )
      .all(team.id, unsigned.id, created.id),
  ).toEqual(before);
  expect(
    db.prepare('SELECT readiness FROM player_readiness WHERE player_id=?').get(created.id)
      ?.readiness,
  ).toBe(0);
});
it('rejects stale revisions, claimed people and started leagues without leaving partial generated people', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 12, preset: 'short' });
  const team = managedTeam(db, 'north-1');
  const unsigned = draftPlayer(db, { role: 'batter' });
  expect(() =>
    addSetupPlayer(db, team.id, { revision: -1, playerId: unsigned.id, playerRevision: 0 }),
  ).toThrow('changed');
  addSetupPlayer(db, team.id, {
    revision: team.revision,
    playerId: unsigned.id,
    playerRevision: unsigned.revision,
  });
  expect(() =>
    addSetupPlayer(db, 'north-2', {
      revision: managedTeam(db, 'north-2').revision,
      playerId: unsigned.id,
      playerRevision: 0,
    }),
  ).toThrow('Unsigned');
  const count = db.prepare('SELECT count(*) AS n FROM players').get()?.n;
  db.exec("UPDATE leagues SET class_locked=1 WHERE id='continental'");
  expect(() =>
    addSetupPlayer(db, team.id, { revision: managedTeam(db, team.id).revision, role: 'pitcher' }),
  ).toThrow('locked');
  expect(db.prepare('SELECT count(*) AS n FROM players').get()?.n).toBe(count);
});
