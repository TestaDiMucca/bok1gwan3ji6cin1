import { generatedManagerQuirks } from './quirks.ts';
import { freezeLegacyManagers, legacyManagerStorage } from './legacy-assignments.ts';
import type { DatabaseSync } from 'node:sqlite';
import { randomFor } from '#helpers/generation/selection';
import type { ManagerIdentity } from '#models/league/manager';
import { defaultArtwork } from '#server/management/portraits';
import { rosterPlayerName } from '#server/seeding/players/localized-player-names';
import { conflict } from '#server/management/errors';

export function createClubManagers(
  db: DatabaseSync,
  clubId: string,
  seed: number,
  locale?: string,
): void {
  const legacy = legacyManagerStorage(db);
  const insert = db.prepare(
    legacy
      ? 'INSERT INTO club_managers(id,team_id,ordinal,name,portrait,age_lines) VALUES(?,?,?,?,?,?) ON CONFLICT(team_id,ordinal) DO NOTHING'
      : 'INSERT INTO managers(id,name,portrait,age_lines) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING',
  );
  for (const ordinal of [1, 2] as const) {
    const id = `${clubId}-manager-${ordinal}`;
    const generated = rosterPlayerName(randomFor(seed, id), undefined, locale);
    const generatedLocale = 'locale' in generated ? generated.locale : undefined;
    const { recipe } = defaultArtwork(id, generatedLocale ?? 'en-US');
    const portrait = {
      ...recipe,
      accessory: 'none',
      hairColor: ordinal === 2 ? 'ash' : recipe.hairColor,
    };
    if (legacy) insert.run(id, clubId, ordinal, generated.name, JSON.stringify(portrait), ordinal);
    else insert.run(id, generated.name, JSON.stringify(portrait), ordinal);
  }
}

type ManagerRow = Omit<ManagerIdentity, 'portrait' | 'quirks'> & {
  portrait: string;
  quirks?: string | null;
};

export function managerIdentity({ portrait, quirks, ...row }: ManagerRow): ManagerIdentity {
  return {
    ...row,
    quirks:
      quirks == null
        ? generatedManagerQuirks(row.id)
        : (JSON.parse(quirks) as ManagerIdentity['quirks']),
    portrait: JSON.parse(portrait) as ManagerIdentity['portrait'],
  };
}

export function clubManagerOptions(
  db: DatabaseSync,
  clubId: string,
): Pick<ManagerIdentity, 'id' | 'name'>[] {
  return db
    .prepare(
      `SELECT m.id,m.name FROM managers m WHERE NOT EXISTS (
    SELECT 1 FROM season_managers a JOIN seasons s ON s.id=a.season_id
    LEFT JOIN season_playoffs p ON p.season_id=s.id
    WHERE a.manager_id=m.id AND a.team_id<>? AND (s.schedule_published=0 OR (p.champion_team_id IS NULL AND
      s.number=(SELECT max(current.number) FROM seasons current WHERE current.league_id=s.league_id AND current.schedule_published=1)))
  ) ORDER BY m.name COLLATE NOCASE,m.id`,
    )
    .all(clubId) as Pick<ManagerIdentity, 'id' | 'name'>[];
}

export function readSeasonManager(
  db: DatabaseSync,
  seasonId: string,
  clubId: string,
): ManagerIdentity | undefined {
  const table = legacyManagerStorage(db) ? 'club_managers' : 'managers';
  const row = db
    .prepare(
      `SELECT m.id,m.name,m.portrait,m.quirks,m.age_lines AS ageLines FROM season_managers a
    JOIN ${table} m ON m.id=a.manager_id WHERE a.season_id=? AND a.team_id=?`,
    )
    .get(seasonId, clubId) as ManagerRow | undefined;
  return row && managerIdentity(row);
}

export function freezeSeasonManagers(
  db: DatabaseSync,
  seasonId: string,
  selections: ReadonlyMap<string, string> = new Map(),
): void {
  if (legacyManagerStorage(db)) return freezeLegacyManagers(db, seasonId, selections);
  const clubs = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id')
    .all(seasonId);
  const incumbent =
    db.prepare(`SELECT a.manager_id AS id FROM season_managers a JOIN seasons s ON s.id=a.season_id
    WHERE a.team_id=? ORDER BY s.number DESC LIMIT 1`);
  const existing = db.prepare(
    'SELECT manager_id FROM season_managers WHERE season_id=? AND team_id=?',
  );
  const insert = db.prepare(
    'INSERT INTO season_managers(season_id,team_id,manager_id) VALUES(?,?,?)',
  );
  for (const { team_id: value } of clubs) {
    const club = String(value);
    if (existing.get(seasonId, club)) continue;
    const available = clubManagerOptions(db, club);
    const preferred =
      selections.get(club) ?? String(incumbent.get(club)?.id ?? `${club}-manager-1`);
    const manager = selections.has(club)
      ? available.find(({ id }) => id === preferred)
      : (available.find(({ id }) => id === preferred) ?? available[0]);
    if (!manager) conflict(`No available manager was selected for ${club}.`);
    insert.run(seasonId, club, manager.id);
  }
}
