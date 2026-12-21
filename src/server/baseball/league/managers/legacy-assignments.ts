import type { DatabaseSync } from 'node:sqlite';

/** Only used while replaying migrations that predate world-level manager identities. */
export function legacyManagerStorage(db: DatabaseSync) {
  return !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='managers'").get();
}

export function freezeLegacyManagers(
  db: DatabaseSync,
  seasonId: string,
  selections: ReadonlyMap<string, string>,
) {
  const clubs = db.prepare('SELECT team_id FROM season_clubs WHERE season_id=?').all(seasonId);
  const preferred = db.prepare(`SELECT coalesce(
    (SELECT a.manager_id FROM season_managers a JOIN seasons s ON s.id=a.season_id
      WHERE a.team_id=m.team_id ORDER BY s.number DESC LIMIT 1),m.id) AS id
    FROM club_managers m WHERE m.team_id=? AND m.ordinal=1`);
  const insert = db.prepare(
    'INSERT INTO season_managers(season_id,team_id,manager_id) VALUES(?,?,?) ON CONFLICT(season_id,team_id) DO NOTHING',
  );
  for (const { team_id: club } of clubs) {
    const manager = selections.get(String(club)) ?? preferred.get(club)?.id;
    if (typeof manager !== 'string') throw new Error(`No manager available for ${club}.`);
    insert.run(seasonId, club, manager);
  }
}
