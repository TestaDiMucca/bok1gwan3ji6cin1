import type { DatabaseSync } from 'node:sqlite';
import { playerLink, publishHeadline, publicHeadlinePlayerName } from './headlines.ts';
import { readScoutingReport } from '#server/baseball/league/scouting/repository';

function destination(db: DatabaseSync, teamId: string) {
  return db
    .prepare(
      `SELECT s.id,s.league_id,s.classification FROM seasons s
    JOIN divisions d ON d.league_id=s.league_id JOIN teams t ON t.division_id=d.id
    JOIN leagues l ON l.id=d.league_id WHERE t.id=? AND s.schedule_published=1
    AND l.competition_kind='ordinary' ORDER BY s.number DESC LIMIT 1`,
    )
    .get(teamId);
}

export function signingHeadline(
  db: DatabaseSync,
  key: string,
  teamId: string,
  playerId: string,
  now: number,
) {
  const dest = destination(db, teamId);
  const name = publicHeadlinePlayerName(db, playerId);
  if (!dest || !name) return;
  if (!isTopPlayer(db, String(dest.league_id), playerId)) return;
  publishHeadline(db, {
    id: 'signing:' + key,
    kind: 'signing',
    teamId,
    seasonId: String(dest.id),
    now,
    values: { player: name },
    links: [playerLink(playerId, name)],
  });
}

function isTopPlayer(db: DatabaseSync, leagueId: string, playerId: string) {
  const report = readScoutingReport(db, leagueId, playerId);
  return Boolean(
    report &&
    [report.total, report.batting, report.fielding, report.pitching].some(
      (c) => c.status === 'ready' && (c.percentile ?? -1) >= 90,
    ),
  );
}

export function tradeHeadline(
  db: DatabaseSync,
  key: string,
  fromTeam: string,
  toTeam: string,
  playerId: string,
  now: number,
  priorAssignment?: string,
) {
  const source = destination(db, fromTeam);
  const dest = destination(db, toTeam);
  const name = publicHeadlinePlayerName(db, playerId);
  const other = db.prepare('SELECT name FROM teams WHERE id=?').get(fromTeam);
  const assignmentLeague =
    priorAssignment &&
    db
      .prepare(
        `SELECT d.league_id FROM teams t
    JOIN divisions d ON d.id=t.division_id WHERE t.id=?`,
      )
      .get(priorAssignment)?.league_id;
  const top =
    source &&
    (isTopPlayer(db, String(source.league_id), playerId) ||
      (assignmentLeague && isTopPlayer(db, String(assignmentLeague), playerId)));
  if (!source || !dest || !name || !other || !top) return false;
  publishHeadline(db, {
    id: 'trade:' + key,
    kind: 'trade',
    teamId: toTeam,
    seasonId: String(dest.id),
    now,
    values: { player: name, other: String(other.name) },
    links: [
      playerLink(playerId, name),
      { label: String(other.name), path: '/teams/' + encodeURIComponent(fromTeam) },
    ],
  });
  return true;
}

export function callupHeadline(
  db: DatabaseSync,
  _key: string,
  teamId: string,
  playerId: string,
  now: number,
) {
  const dest = destination(db, teamId);
  if (!dest || dest.classification !== 'sun') return;
  if (db.prepare('SELECT 1 FROM player_sun_debuts WHERE player_id=?').get(playerId)) return;
  const name = publicHeadlinePlayerName(db, playerId);
  if (!name) return;
  publishHeadline(db, {
    milestone: true,
    id: 'first-callup:' + playerId,
    kind: 'callup',
    teamId,
    seasonId: String(dest.id),
    now,
    values: { player: name },
    links: [playerLink(playerId, name)],
  });
}

export function rosterPromotionHeadline(
  db: DatabaseSync,
  teamId: string,
  role: 'lineup' | 'rotation',
  promotedId: string,
  demotedId: string,
  now: number,
) {
  const dest = destination(db, teamId);
  const promoted = publicHeadlinePlayerName(db, promotedId);
  const demoted = publicHeadlinePlayerName(db, demotedId);
  if (!dest || !promoted || !demoted) return;
  publishHeadline(db, {
    id: ['roster-promotion', teamId, role, promotedId, demotedId, now].join(':'),
    kind: 'rosterPromotion',
    teamId,
    seasonId: String(dest.id),
    now,
    values: { player: promoted, demoted, role },
    links: [playerLink(promotedId, promoted), playerLink(demotedId, demoted)],
  });
}
