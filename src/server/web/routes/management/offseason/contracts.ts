import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { missing } from '#server/application/management/errors';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { requireSession } from '#server/web/routes/management/auth';

type Params = { id: string };

export function registerCommissionerContracts(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
) {
  const path = '/api/manage/teams/:id/contracts';
  app.get<{ Params: Params }>(path, (req) => {
    requireSession(db, req);
    return readOptions(db, req.params.id);
  });
  for (const action of ['assign', 'release'] as const) {
    app.post<{ Params: Params }>(`${path}/${action}`, async (req) => {
      const { account } = requireSession(db, req);
      await host.writeEntityCrud({
        kind: action === 'assign' ? 'contract-assign' : 'contract-release',
        actor: account.username,
        accountId: account.id,
        id: req.params.id,
        input: req.body,
      });
      return readOptions(db, req.params.id);
    });
  }
}

function readOptions(db: DatabaseSync, teamId: string) {
  const team = db.prepare('SELECT revision FROM teams WHERE id=?').get(teamId);
  if (!team) missing('Club not found.');
  const unsigned = db
    .prepare(
      `SELECT p.id,p.role,p.player,p.revision FROM players p
       WHERE p.public_known=1 AND p.retired=0
         AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=p.id AND m.ended_at IS NULL)
         AND NOT EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=p.id AND c.status='active')
         AND NOT EXISTS(SELECT 1 FROM offseason_offers o WHERE o.player_id=p.id AND o.status='live')
       ORDER BY p.surname_sort,p.id LIMIT 200`,
    )
    .all()
    .map((row) => ({
      id: String(row.id),
      role: row.role as 'batter' | 'pitcher',
      name: displayPlayerName(JSON.parse(String(row.player))).name,
      playerRevision: Number(row.revision),
    }));
  const releasable = db
    .prepare(
      `SELECT p.id,p.role,p.player,p.revision,m.slot FROM players p
       JOIN player_contracts c ON c.player_id=p.id AND c.status='active' AND c.team_id=?
       JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
       WHERE m.role=p.role AND p.public_known=1
       ORDER BY p.role,m.slot,p.id`,
    )
    .all(teamId)
    .filter((row) => inOffseason(db, teamId) || Number(row.slot) > (row.role === 'batter' ? 9 : 5))
    .map((row) => ({
      id: String(row.id),
      role: row.role as 'batter' | 'pitcher',
      name: displayPlayerName(JSON.parse(String(row.player))).name,
      slot: Number(row.slot),
      playerRevision: Number(row.revision),
    }));
  return {
    teamRevision: Number(team.revision),
    unsigned,
    releasable,
    availableSlots: {
      batter: availableSlots(db, teamId, 'batter'),
      pitcher: availableSlots(db, teamId, 'pitcher'),
    },
  };
}

function availableSlots(db: DatabaseSync, teamId: string, role: 'batter' | 'pitcher') {
  const used = new Set(
    db
      .prepare(
        'SELECT slot FROM player_memberships WHERE team_id=? AND role=? AND ended_at IS NULL',
      )
      .all(teamId, role)
      .map((row) => Number(row.slot)),
  );
  return Array.from({ length: initialFinancialPolicy.rosterTargets[role] }, (_, index) => index + 1)
    .filter((slot) => !used.has(slot))
    .filter((slot) => inOffseason(db, teamId) || slot > (role === 'batter' ? 9 : 5));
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
