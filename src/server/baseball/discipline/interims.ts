import type { DatabaseSync } from 'node:sqlite';
import {
  clubManagerOptions,
  managerIdentity,
  readSeasonManager,
} from '#server/baseball/league/managers/assignments';
import { readCoach, seasonCoaches } from '#server/baseball/coaching/staff';
import type { ManagerIdentity } from '#models/league/manager';

export function releaseInactiveInterims(db: DatabaseSync): void {
  db.exec(`DELETE FROM discipline_interims AS i WHERE NOT EXISTS (
    SELECT 1 FROM seasons s JOIN season_managers a ON a.season_id=s.id AND a.team_id=i.team_id
    LEFT JOIN season_playoffs p ON p.season_id=s.id
    WHERE s.id=i.season_id AND a.manager_id=i.original_id AND p.champion_team_id IS NULL
      AND s.schedule_published=1 AND s.number=(SELECT max(n.number) FROM seasons n
        WHERE n.league_id=s.league_id AND n.schedule_published=1)
      AND EXISTS(SELECT 1 FROM discipline_cases c WHERE c.actor_kind='manager'
        AND c.actor_id=i.original_id AND c.served<c.games)
  );
  DELETE FROM discipline_waiting_managers AS w WHERE NOT EXISTS (
    SELECT 1 FROM discipline_interims i WHERE i.season_id=w.season_id AND i.team_id=w.team_id
  );`);
}

export function prepareInterims(db: DatabaseSync, seasonId: string, teamId: string): void {
  const original = readSeasonManager(db, seasonId, teamId);
  const current = db
    .prepare('SELECT * FROM discipline_interims WHERE season_id=? AND team_id=?')
    .get(seasonId, teamId);
  if (!original || !isSuspended(db, original.id, 'manager')) {
    if (current) {
      db.prepare('DELETE FROM discipline_interims WHERE season_id=? AND team_id=?').run(
        seasonId,
        teamId,
      );
      db.prepare('DELETE FROM discipline_waiting_managers WHERE season_id=? AND team_id=?').run(
        seasonId,
        teamId,
      );
    }
    return;
  }
  if (retainInterim(db, current, original.id, seasonId, teamId)) return;
  const occupied = db.prepare(
    'SELECT 1 FROM discipline_interims WHERE acting_kind=? AND acting_id=?',
  );
  const bench = seasonCoaches(db, seasonId, teamId).bench;
  const coach =
    bench && !occupied.get('coach', bench.id) && !isSuspended(db, bench.id, 'coach')
      ? bench
      : undefined;
  const manager = coach
    ? undefined
    : clubManagerOptions(db, teamId).find(
        ({ id }) =>
          id !== original.id &&
          !occupied.get('manager', id) &&
          !isSuspended(db, id, 'manager') &&
          !db.prepare('SELECT 1 FROM discipline_waiting_managers WHERE manager_id=?').get(id),
      );
  db.prepare(
    `INSERT INTO discipline_interims VALUES(?,?,?,?,?)
    ON CONFLICT(season_id,team_id) DO UPDATE SET original_id=excluded.original_id,
      acting_kind=excluded.acting_kind,acting_id=excluded.acting_id`,
  ).run(
    seasonId,
    teamId,
    original.id,
    coach ? 'coach' : manager ? 'manager' : null,
    coach?.id ?? manager?.id ?? null,
  );
}

function isSuspended(db: DatabaseSync, id: string, kind: 'manager' | 'coach'): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM discipline_cases WHERE actor_kind=? AND actor_id=? AND served<games LIMIT 1`,
      )
      .get(kind, id),
  );
}

function retainInterim(
  db: DatabaseSync,
  current: Record<string, unknown> | undefined,
  originalId: string,
  seasonId: string,
  teamId: string,
): boolean {
  if (current?.original_id !== originalId || !current.acting_id) return false;
  const id = String(current.acting_id);
  const kind = current.acting_kind as 'manager' | 'coach';
  const retired =
    kind === 'coach'
      ? readCoach(db, id)?.retired !== false
      : !db
          .prepare(
            'SELECT 1 FROM manager_time WHERE manager_id=? AND retired=0 AND retirement_pending=0',
          )
          .get(id);
  const suspended = isSuspended(db, id, kind);
  if (!retired && !suspended) return true;
  // Keep the suspended interim's club for service while another person covers.
  if (kind === 'manager' && suspended)
    db.prepare('INSERT OR IGNORE INTO discipline_waiting_managers VALUES(?,?,?)').run(
      seasonId,
      teamId,
      id,
    );
  db.prepare(
    'UPDATE discipline_interims SET acting_kind=NULL,acting_id=NULL WHERE season_id=? AND team_id=?',
  ).run(seasonId, teamId);
  return false;
}

export function effectiveManager(
  db: DatabaseSync,
  seasonId: string,
  teamId: string,
): {
  manager: ManagerIdentity | undefined;
  kind?: 'coach' | 'manager';
} {
  const original = readSeasonManager(db, seasonId, teamId);
  const interim = db
    .prepare(
      'SELECT original_id,acting_kind,acting_id FROM discipline_interims WHERE season_id=? AND team_id=?',
    )
    .get(seasonId, teamId);
  if (
    !original ||
    !interim ||
    interim.original_id !== original.id ||
    !db
      .prepare(
        "SELECT 1 FROM discipline_cases WHERE actor_kind='manager' AND actor_id=? AND served<games LIMIT 1",
      )
      .get(original.id)
  )
    return { manager: original };
  if (!interim.acting_id) return { manager: undefined };
  if (interim.acting_kind === 'coach') {
    const coach = readCoach(db, String(interim.acting_id));
    return coach ? { manager: coach, kind: 'coach' } : { manager: undefined };
  }
  const row = db
    .prepare('SELECT *,age_lines AS ageLines FROM managers WHERE id=?')
    .get(String(interim.acting_id)) as unknown as Parameters<typeof managerIdentity>[0] | undefined;
  return row ? { manager: managerIdentity(row), kind: 'manager' } : { manager: undefined };
}
