import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { readWorldPlayer } from '#server/baseball/players/directory';
import { managedLeague } from '#server/application/management/leagues/drafts';
import { applyClosureWrite } from '#server/application/management/closures';
import { applyFarmDailyWrite, readFarmSettings } from '#server/baseball/farms/daily/repository';
import {
  provisionPendingDefaultFarms,
  removeExplicitFarmAffiliate,
  replaceAutomaticFarmWithAffiliate,
} from './default-farms.ts';

it('retains a known demotee and the same paid farm when an affiliate is replaced and restored', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 63, preset: 'short' });
  initializeLeague(db, { league: 'coastal', seed: 64, preset: 'short' });
  const affiliate = String(
    db
      .prepare(
        "SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal' ORDER BY t.id LIMIT 1",
      )
      .get()?.id,
  );
  db.prepare(
    `UPDATE club_farm_links SET active=0 WHERE kind='automatic' AND parent_team_id IN
     (SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal')`,
  ).run();
  db.prepare("UPDATE leagues SET classification='earth' WHERE id='coastal'").run();
  inTransaction(db, () => {
    let pending = 1;
    while (pending > 0)
      pending = provisionPendingDefaultFarms(db, { farmLimit: 10, playerBatchSize: 25 });
  });
  const parentTeamId = 'north-1';
  const farmTeamId = `farm:${parentTeamId}`;
  const playerId = String(
    db
      .prepare(
        'SELECT player_id FROM player_memberships WHERE team_id=? AND ended_at IS NULL ORDER BY player_id LIMIT 1',
      )
      .get(farmTeamId)?.player_id,
  );
  db.prepare('UPDATE players SET public_known=1 WHERE id=?').run(playerId);
  const assignmentBefore = db
    .prepare('SELECT team_id,slot FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
    .get(playerId);
  const contractBefore = db
    .prepare(
      "SELECT id,team_id,salary,seasons,start_club_season_ordinal,status FROM player_contracts WHERE player_id=? AND status='active'",
    )
    .get(playerId);
  const farmPlayersBefore = Number(
    db
      .prepare(
        'SELECT count(*) AS count FROM player_memberships WHERE team_id=? AND ended_at IS NULL',
      )
      .get(farmTeamId)?.count,
  );
  const grantsBefore = Number(
    db
      .prepare('SELECT count(*) AS count FROM farm_bootstrap_receipts WHERE team_id=?')
      .get(parentTeamId)?.count,
  );

  expect(() => replaceAutomaticFarmWithAffiliate(db, parentTeamId, affiliate, -1)).toThrow(
    'changed',
  );
  const replacement = replaceAutomaticFarmWithAffiliate(db, parentTeamId, affiliate);
  expect(replacement.inactiveFarmTeamId).toBe(farmTeamId);
  expect(
    db.prepare('SELECT active FROM club_farm_links WHERE farm_team_id=?').get(farmTeamId),
  ).toEqual({
    active: 0,
  });
  expect(readWorldPlayer(db, playerId)?.team).toMatchObject({
    id: parentTeamId,
    assignmentStatus: 'reserve',
  });
  expect(
    db
      .prepare('SELECT team_id,slot FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(playerId),
  ).toEqual(assignmentBefore);
  expect(
    db
      .prepare(
        "SELECT id,team_id,salary,seasons,start_club_season_ordinal,status FROM player_contracts WHERE player_id=? AND status='active'",
      )
      .get(playerId),
  ).toEqual(contractBefore);

  expect(removeExplicitFarmAffiliate(db, parentTeamId)).toBe(farmTeamId);
  expect(
    db.prepare('SELECT active FROM club_farm_links WHERE farm_team_id=?').get(farmTeamId),
  ).toEqual({
    active: 1,
  });
  expect(
    Number(
      db
        .prepare(
          'SELECT count(*) AS count FROM player_memberships WHERE team_id=? AND ended_at IS NULL',
        )
        .get(farmTeamId)?.count,
    ),
  ).toBe(farmPlayersBefore);
  expect(
    Number(
      db
        .prepare('SELECT count(*) AS count FROM farm_bootstrap_receipts WHERE team_id=?')
        .get(parentTeamId)?.count,
    ),
  ).toBe(grantsBefore);
  const league = managedLeague(db, 'continental');
  const champion = String(
    db
      .prepare(
        "SELECT team_id FROM season_clubs WHERE season_id='continental-1' ORDER BY team_id LIMIT 1",
      )
      .get()?.team_id,
  );
  db.prepare(
    "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES('continental-1','{}',?)",
  ).run(champion);
  inTransaction(db, () =>
    applyClosureWrite(db, {
      kind: 'schedule',
      target: 'league',
      id: league.id,
      revision: league.revision,
      now: 1,
    }),
  );
  inTransaction(db, () => applyClosureWrite(db, { kind: 'process', now: 2 }));
  expect(db.prepare("SELECT archived FROM leagues WHERE id='continental'").get()).toEqual({
    archived: 1,
  });
  expect(
    db
      .prepare('SELECT active FROM club_farm_links WHERE parent_team_id=? AND farm_team_id=?')
      .get(parentTeamId, farmTeamId)?.active,
  ).toBe(0);
});

it('keeps farm pools and daily settings isolated by world database', () => {
  using first = openLeagueDatabase();
  using second = openLeagueDatabase();
  initializeLeague(first, { seed: 65, preset: 'short' });
  initializeLeague(second, { seed: 66, preset: 'short' });
  const now = Date.parse('2026-06-01T00:00:00Z');
  inTransaction(first, () =>
    applyFarmDailyWrite(first, { kind: 'initialize', now, timeZone: 'UTC' }),
  );
  inTransaction(second, () =>
    applyFarmDailyWrite(second, { kind: 'initialize', now, timeZone: 'UTC' }),
  );
  const settings = readFarmSettings(first);
  inTransaction(first, () =>
    applyFarmDailyWrite(first, {
      kind: 'settings',
      now,
      revision: settings.revision,
      enabled: true,
      dailyTime: '20:30',
    }),
  );
  expect(readFarmSettings(first).dailyTime).toBe('20:30');
  expect(readFarmSettings(second).dailyTime).toBe('19:00');
  expect(
    Number(
      first.prepare("SELECT count(*) AS count FROM leagues WHERE id='__farm_pool__earth'").get()
        ?.count,
    ),
  ).toBe(1);
  expect(
    Number(
      second.prepare("SELECT count(*) AS count FROM leagues WHERE id='__farm_pool__earth'").get()
        ?.count,
    ),
  ).toBe(1);
});
