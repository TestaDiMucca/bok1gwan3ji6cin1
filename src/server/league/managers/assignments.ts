import { generatedManagerTraits } from './strategy/traits.ts';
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
): string {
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
  if (
    !legacy &&
    db
      .prepare('PRAGMA table_info(managers)')
      .all()
      .some((row) => row.name === 'traits')
  ) {
    const update = db.prepare('UPDATE managers SET traits=? WHERE id=? AND traits IS NULL');
    for (const ordinal of [1, 2]) {
      const id = `${clubId}-manager-${ordinal}`;
      update.run(JSON.stringify(generatedManagerTraits(id)), id);
    }
  }
  return `${clubId}-manager-1`;
}

type ManagerRow = Omit<ManagerIdentity, 'portrait' | 'quirks' | 'traits'> & {
  portrait: string;
  quirks?: string | null;
  traits?: string | null;
};

export function managerIdentity({ portrait, quirks, traits, ...row }: ManagerRow): ManagerIdentity {
  return {
    id: row.id,
    name: row.name,
    ageLines: row.ageLines,
    revision: row.revision,
    traits: traits == null ? generatedManagerTraits(row.id) : JSON.parse(traits),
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
      `SELECT m.*,m.age_lines AS ageLines FROM season_managers a
    JOIN ${table} m ON m.id=a.manager_id WHERE a.season_id=? AND a.team_id=?`,
    )
    .get(seasonId, clubId) as ManagerRow | undefined;
  return row && managerIdentity(row);
}

export function freezeSeasonManagers(
  db: DatabaseSync,
  seasonId: string,
  selections: ReadonlyMap<string, string> = new Map(),
  selectedOnly = false,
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
  clubs.sort(
    (a, b) => Number(selections.has(String(b.team_id))) - Number(selections.has(String(a.team_id))),
  );
  for (const { team_id: value } of clubs) {
    const club = String(value);
    if (existing.get(seasonId, club) || (selectedOnly && !selections.has(club))) continue;
    const available = clubManagerOptions(db, club);
    const preferred =
      selections.get(club) ?? String(incumbent.get(club)?.id ?? `${club}-manager-1`);
    const manager = selections.has(club)
      ? available.find(({ id }) => id === preferred)
      : available.find(({ id }) => id === preferred);
    if (!manager && selections.has(club))
      conflict(`No available manager was selected for ${club}.`);
    if (manager) insert.run(seasonId, club, manager.id);
  }
}

/** Called by the league writer before any first-game inputs are frozen. */
export function startSeasonManagers(
  db: DatabaseSync,
  seasonIds: readonly string[],
  now: number,
): void {
  const unstarted = seasonIds.filter((id) => {
    const season = db
      .prepare('SELECT started_at FROM seasons WHERE id=? AND schedule_published=1')
      .get(id);
    if (!season || season.started_at != null) return false;
    return !db
      .prepare(
        `SELECT 1 FROM scheduled_games g JOIN league_game_runs r ON r.game_id=g.id
      WHERE g.season_id=? OR g.away_season_id=? LIMIT 1`,
      )
      .get(id, id);
  });
  if (!unstarted.length) return;
  const placeholders = unstarted.map(() => '?').join(',');
  const vacancies = db
    .prepare(
      `SELECT sc.season_id AS seasonId,sc.team_id AS teamId
    FROM season_clubs sc JOIN teams t ON t.id=sc.team_id
    LEFT JOIN world_cities c ON c.id=t.city_id
    LEFT JOIN season_managers a ON a.season_id=sc.season_id AND a.team_id=sc.team_id
    WHERE sc.season_id IN (${placeholders}) AND a.manager_id IS NULL
    ORDER BY coalesce(c.population,0) DESC,sc.team_id,sc.season_id`,
    )
    .all(...unstarted);
  const insert = db.prepare(
    'INSERT INTO season_managers(season_id,team_id,manager_id) VALUES(?,?,?)',
  );
  for (const row of vacancies) {
    const club = String(row.teamId);
    const manager = clubManagerOptions(db, club)[0];
    if (manager) insert.run(String(row.seasonId), club, manager.id);
  }
  const mark = db.prepare('UPDATE seasons SET started_at=? WHERE id=? AND started_at IS NULL');
  for (const id of unstarted) mark.run(now, id);
}
