import type { DatabaseSync } from 'node:sqlite';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { associatePlayer } from '#server/baseball/players/memberships';
import { assignContractPlayer } from '#server/baseball/offseason/finance/operations';
import { planRoster } from '#server/baseball/offseason/trades/roster-pressure';
import { activity } from '#server/application/management/accounts';
import { conflict, invalid, missing, object } from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';

export function editCommissionerContract(
  db: DatabaseSync,
  id: string,
  input: unknown,
  account: { id: string; username: string },
  action: 'assign' | 'release',
) {
  const req = { body: input, params: { id } };
  if (action === 'assign') {
    const body = object(req.body);
    const playerId = stringField(body.playerId, 'Choose a player.');
    const operationKey = operationField(body.operationKey);
    const reason = reasonField(body.reason);
    const salary = integerField(body.salary, initialFinancialPolicy.minimumSalary, 1_000_000);
    const seasons = integerField(body.seasons, 1, initialFinancialPolicy.maximumTerm);
    const slot = integerField(body.slot, 1, 25);
    const playerRevision = integerField(body.playerRevision, 0, Number.MAX_SAFE_INTEGER);
    const teamRevision = integerField(body.teamRevision, 0, Number.MAX_SAFE_INTEGER);
    inTransaction(db, () => {
      requireTeam(db, req.params.id);
      const requestKey = `commissioner:${account.id}:${operationKey}/request`;
      const payload = JSON.stringify([
        req.params.id,
        playerId,
        playerRevision,
        teamRevision,
        slot,
        salary,
        seasons,
        reason,
      ]);
      const previous = db
        .prepare('SELECT payload FROM contract_operations WHERE operation_key=?')
        .get(requestKey);
      if (previous) {
        if (previous.payload !== payload)
          conflict('This operation key was used with different details.');
        return;
      }
      const person = db
        .prepare('SELECT role,revision,retired,public_known FROM players WHERE id=?')
        .get(playerId);
      if (
        !person ||
        person.retired ||
        !person.public_known ||
        person.revision !== playerRevision ||
        !['batter', 'pitcher'].includes(String(person.role))
      )
        conflict('This player is no longer available. Reload the team.');
      if (
        db
          .prepare(
            `SELECT 1 FROM player_memberships WHERE player_id=? AND ended_at IS NULL
             UNION ALL SELECT 1 FROM player_contracts WHERE player_id=? AND status='active'
             UNION ALL SELECT 1 FROM offseason_offers WHERE player_id=? AND status='live' LIMIT 1`,
          )
          .get(playerId, playerId, playerId)
      )
        conflict('This player is already assigned or has a live offer.');
      const role = String(person.role) as 'batter' | 'pitcher';
      if (slot > initialFinancialPolicy.rosterTargets[role]) invalid('Choose an open roster slot.');
      if (
        db
          .prepare(
            'SELECT 1 FROM player_memberships WHERE team_id=? AND role=? AND slot=? AND ended_at IS NULL',
          )
          .get(req.params.id, role, slot)
      )
        conflict('That roster slot is occupied. Reload the team.');
      const actualTeamRevision = db
        .prepare('SELECT revision FROM teams WHERE id=?')
        .get(req.params.id)?.revision;
      if (actualTeamRevision !== teamRevision)
        conflict('The team changed. Reload it and try again.');
      const existed = db
        .prepare('SELECT 1 FROM contract_operations WHERE operation_key=?')
        .get(`commissioner:${account.id}:${operationKey}`);
      assignContractPlayer(
        db,
        {
          playerId,
          teamId: req.params.id,
          playerRevision,
          teamRevision,
          assignmentTeamRevision: teamRevision,
          slot,
          salary,
          seasons,
          operationKey: `commissioner:${account.id}:${operationKey}`,
          source: 'commissioner',
        },
        Date.now(),
      );
      if (!inOffseason(db, req.params.id)) assertPlayable(db, req.params.id);
      db.prepare('INSERT INTO contract_operations(operation_key,payload) VALUES(?,?)').run(
        requestKey,
        payload,
      );
      if (!existed) activity(db, account.username, `Assigned player (${reason})`, playerId);
    });
  } else {
    const body = object(req.body);
    const playerId = stringField(body.playerId, 'Choose a player.');
    const operationKey = `commissioner:${account.id}:${operationField(body.operationKey)}`;
    const reason = reasonField(body.reason);
    const playerRevision = integerField(body.playerRevision, 0, Number.MAX_SAFE_INTEGER);
    const teamRevision = integerField(body.teamRevision, 0, Number.MAX_SAFE_INTEGER);
    inTransaction(db, () => {
      requireTeam(db, req.params.id);
      const payload = JSON.stringify([
        req.params.id,
        playerId,
        playerRevision,
        teamRevision,
        reason,
      ]);
      const prior = db
        .prepare('SELECT payload FROM contract_operations WHERE operation_key=?')
        .get(operationKey);
      if (prior) {
        if (prior.payload !== payload)
          conflict('This operation key was used with different details.');
        return;
      }
      const person = db
        .prepare(
          `SELECT p.revision,p.role,m.team_id AS assignmentTeamId,m.slot,c.team_id AS employerTeamId,
             c.salary,c.seasons
           FROM players p JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
           JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
           WHERE p.id=?`,
        )
        .get(playerId);
      if (!person || person.revision !== playerRevision || person.employerTeamId !== req.params.id)
        conflict('This contract changed. Reload the team.');
      const role = String(person.role) as 'batter' | 'pitcher';
      const starterSlots = role === 'batter' ? 9 : 5;
      if (Number(person.slot) <= starterSlots && !inOffseason(db, String(person.assignmentTeamId)))
        conflict('Move this player to a reserve slot before release.');
      if (person.assignmentTeamId && hasLiveGame(db, String(person.assignmentTeamId)))
        conflict('Finish the current game before releasing this player.');
      if (hasLiveGame(db, req.params.id))
        conflict('Finish the current game before changing this contract.');
      const actualTeamRevision = db
        .prepare('SELECT revision FROM teams WHERE id=?')
        .get(req.params.id)?.revision;
      if (actualTeamRevision !== teamRevision)
        conflict('The team changed. Reload it and try again.');
      associatePlayer(db, playerId, null, undefined, Date.now(), {
        operationKey,
        salary: Number(person.salary),
        seasons: Number(person.seasons),
        source: 'commissioner',
      });
      if (!inOffseason(db, String(person.assignmentTeamId)))
        assertPlayable(db, String(person.assignmentTeamId));
      db.prepare('INSERT INTO contract_operations(operation_key,payload) VALUES(?,?)').run(
        operationKey,
        payload,
      );
      activity(db, account.username, `Released player (${reason})`, playerId);
    });
  }
}
function hasLiveGame(db: DatabaseSync, teamId: string) {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM scheduled_games g JOIN league_game_runs r ON r.game_id=g.id
         WHERE r.status='live' AND (g.home_team_id=? OR g.away_team_id=?) LIMIT 1`,
      )
      .get(teamId, teamId),
  );
}

function requireTeam(db: DatabaseSync, teamId: string) {
  if (!db.prepare('SELECT 1 FROM teams WHERE id=?').get(teamId)) missing('Club not found.');
}

function stringField(value: unknown, message: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) invalid(message);
  return value.trim();
}

function operationField(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9-]{8,100}$/.test(value))
    invalid('Choose a valid operation key.');
  return value;
}

function reasonField(value: unknown) {
  if (typeof value !== 'string' || value.trim().length < 5 || value.trim().length > 500)
    invalid('Enter a reason with 5 to 500 characters.');
  return value.trim();
}

function integerField(value: unknown, min: number, max: number) {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max)
    invalid('Enter valid contract terms.');
  return Number(value);
}

function inOffseason(db: DatabaseSync, teamId: string) {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM offseason_windows w JOIN season_clubs c ON c.season_id=w.season_id
    WHERE c.team_id=? AND w.phase IN ('renewing','market','repair','ready')
    AND NOT EXISTS(SELECT 1 FROM seasons n JOIN seasons s ON s.id=w.season_id
      WHERE n.league_id=s.league_id AND n.number>s.number AND n.schedule_published=1)`,
      )
      .get(teamId),
  );
}

function assertPlayable(db: DatabaseSync, teamId: string) {
  if (!planRoster(db, teamId, [], [], Date.now()))
    conflict('The change would leave the club without legal healthy coverage.');
}
