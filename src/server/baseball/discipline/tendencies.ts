import type { DatabaseSync } from 'node:sqlite';
import type { DisciplineRole, Tactic } from '#models/discipline';
import { tacticsForRole } from '#models/discipline';
import { randomFor } from '#helpers/generation/selection';
import { invalid } from '#server/application/management/errors';
import { withSignCoordinator } from '#server/baseball/league/managers/quirks';
import type { ManagerQuirk } from '#models/manager-quirks';

export function eligibleTactics(role: DisciplineRole): readonly Tactic[] {
  return tacticsForRole[role];
}

export function generateTactics(id: string, role: DisciplineRole, baseline: number): Tactic[] {
  // Lower baseline players are more likely to seek an advantage.
  const chance = Math.max(0.015, Math.min(0.24, 0.09 - baseline * 0.12));
  return eligibleTactics(role).filter(
    (tactic) => randomFor(23, `${id}/tendency/v1/${tactic}`)() < chance,
  );
}

export function prepareTendencies(db: DatabaseSync, teamIds?: readonly string[]): void {
  if (teamIds && !teamIds.length) return;
  const rows = db
    .prepare(
      `SELECT d.player_id,d.role,d.baseline FROM discipline_tendencies d
    WHERE d.tactics IS NULL ${
      teamIds
        ? `AND EXISTS (SELECT 1 FROM player_memberships m
      WHERE m.player_id=d.player_id AND m.ended_at IS NULL AND m.team_id IN (${teamIds.map(() => '?').join(',')}))`
        : ''
    }`,
    )
    .all(...(teamIds ?? []));
  const update = db.prepare(
    'UPDATE discipline_tendencies SET tactics=? WHERE player_id=? AND tactics IS NULL',
  );
  for (const row of rows)
    update.run(
      JSON.stringify(
        generateTactics(String(row.player_id), row.role as DisciplineRole, Number(row.baseline)),
      ),
      row.player_id,
    );
}

export function readTactics(db: DatabaseSync, id: string): readonly Tactic[] {
  const row = db
    .prepare('SELECT role,baseline,tactics FROM discipline_tendencies WHERE player_id=?')
    .get(id);
  if (!row) return [];
  return row.tactics
    ? JSON.parse(String(row.tactics))
    : generateTactics(id, row.role as DisciplineRole, Number(row.baseline));
}

export function readTacticList(db: DatabaseSync, ids: readonly string[]) {
  return Object.fromEntries(
    db
      .prepare(
        `SELECT player_id,role,baseline,tactics FROM discipline_tendencies
      WHERE player_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(ids))
      .map((row) => [
        String(row.player_id),
        row.tactics
          ? (JSON.parse(String(row.tactics)) as Tactic[])
          : generateTactics(
              String(row.player_id),
              row.role as DisciplineRole,
              Number(row.baseline),
            ),
      ]),
  ) as Record<string, readonly Tactic[]>;
}

export function saveTactics(db: DatabaseSync, id: string, value: unknown): void {
  if (value === undefined) return;
  const role = db.prepare('SELECT role FROM discipline_tendencies WHERE player_id=?').get(id)
    ?.role as DisciplineRole;
  if (
    !Array.isArray(value) ||
    new Set(value).size !== value.length ||
    !value.every((key) => eligibleTactics(role).includes(key as Tactic))
  )
    invalid('Choose distinct tactics for the player role.');
  db.prepare('UPDATE discipline_tendencies SET tactics=? WHERE player_id=?').run(
    JSON.stringify(value),
    id,
  );
}

export function disciplineSchema(db: DatabaseSync): void {
  // Save the initial ratings when each identity is created.
  const baseline = (prefix: string) => `CASE ${prefix}.role WHEN 'pitcher' THEN
    (coalesce(json_extract(${prefix}.player,'$.pitchingProfile.whiff'),0) +
     coalesce(json_extract(${prefix}.player,'$.pitchingProfile.command'),0))/2
    ELSE (coalesce(json_extract(${prefix}.player,'$.battingProfile.contact'),0) +
     coalesce(json_extract(${prefix}.player,'$.battingProfile.power'),0))/2 END`;
  db.exec(`
    CREATE TABLE discipline_tendencies (
      player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('batter','pitcher')),
      baseline REAL NOT NULL, version INTEGER NOT NULL DEFAULT 1,
      tactics TEXT CHECK(tactics IS NULL OR json_valid(tactics))
    ) STRICT;
    INSERT INTO discipline_tendencies(player_id,role,baseline)
      SELECT p.id,p.role,${baseline('p')} FROM players p;
    CREATE TRIGGER discipline_player_created AFTER INSERT ON players BEGIN
      INSERT INTO discipline_tendencies(player_id,role,baseline)
        VALUES(NEW.id,NEW.role,${baseline('NEW')});
    END;
    CREATE TABLE discipline_cases (
      id TEXT PRIMARY KEY, game_id TEXT NOT NULL REFERENCES scheduled_games(id) ON DELETE CASCADE,
      actor_id TEXT NOT NULL, actor_kind TEXT NOT NULL CHECK(actor_kind IN ('player','manager','coach')),
      tactic TEXT NOT NULL, season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE, team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      confirmed_at INTEGER NOT NULL, games INTEGER NOT NULL CHECK(games>0),
      served INTEGER NOT NULL DEFAULT 0 CHECK(served>=0 AND served<=games),
      checks INTEGER CHECK(checks BETWEEN 0 AND 15),
      returned_at INTEGER, evidence TEXT NOT NULL CHECK(json_valid(evidence)),
      UNIQUE(game_id,actor_kind,actor_id,tactic)
    ) STRICT;
    CREATE INDEX discipline_actor_cases ON discipline_cases(actor_kind,actor_id,confirmed_at,id);
    CREATE TABLE discipline_credits (
      game_id TEXT NOT NULL REFERENCES scheduled_games(id) ON DELETE CASCADE, case_id TEXT NOT NULL REFERENCES discipline_cases(id) ON DELETE CASCADE,
      actor_kind TEXT NOT NULL, actor_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('suspension','check')),
      PRIMARY KEY(game_id,actor_kind,actor_id,kind,case_id)
    ) STRICT;
    CREATE UNIQUE INDEX discipline_one_service ON discipline_credits(game_id,actor_kind,actor_id) WHERE kind='suspension';
    CREATE TABLE discipline_interims (
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE, team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      original_id TEXT NOT NULL REFERENCES managers(id) ON DELETE CASCADE,
      acting_kind TEXT CHECK(acting_kind IN ('coach','manager')), acting_id TEXT,
      PRIMARY KEY(season_id,team_id), CHECK((acting_kind IS NULL)=(acting_id IS NULL))
    ) STRICT;
    CREATE UNIQUE INDEX discipline_interim_person ON discipline_interims(acting_kind,acting_id) WHERE acting_id IS NOT NULL;
    CREATE TABLE discipline_waiting_managers (
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      manager_id TEXT NOT NULL REFERENCES managers(id) ON DELETE CASCADE,
      PRIMARY KEY(season_id,team_id,manager_id), UNIQUE(manager_id)
    ) STRICT;
  `);
  prepareTendencies(db);
  const update = db.prepare('UPDATE managers SET quirks=? WHERE id=?');
  for (const row of db.prepare('SELECT id,quirks FROM managers').all()) {
    const quirks = row.quirks ? (JSON.parse(String(row.quirks)) as ManagerQuirk[]) : [];
    const assigned = withSignCoordinator(String(row.id), quirks);
    if (assigned !== quirks) update.run(JSON.stringify(assigned), row.id);
  }
}
