import type { DatabaseSync } from 'node:sqlite';

/** Undo service and cases for games that the world will replay. */
export function resetDiscipline(db: DatabaseSync, seasonIds: readonly string[]): void {
  const seasons = JSON.stringify(seasonIds);
  const games = db
    .prepare(
      `SELECT id FROM scheduled_games
    WHERE season_id IN (SELECT value FROM json_each(?)) OR away_season_id IN (SELECT value FROM json_each(?))`,
    )
    .all(seasons, seasons)
    .map(({ id }) => id);
  const ids = JSON.stringify(games);
  const actors = db
    .prepare(
      `SELECT actor_kind,actor_id FROM discipline_cases
    WHERE game_id IN (SELECT value FROM json_each(?))
    UNION SELECT actor_kind,actor_id FROM discipline_credits WHERE game_id IN (SELECT value FROM json_each(?))`,
    )
    .all(ids, ids);
  db.prepare(
    'DELETE FROM discipline_credits WHERE game_id IN (SELECT value FROM json_each(?))',
  ).run(ids);
  db.prepare('DELETE FROM discipline_cases WHERE game_id IN (SELECT value FROM json_each(?))').run(
    ids,
  );
  db.prepare(
    'DELETE FROM discipline_interims WHERE season_id IN (SELECT value FROM json_each(?))',
  ).run(seasons);
  db.prepare(
    'DELETE FROM discipline_waiting_managers WHERE season_id IN (SELECT value FROM json_each(?))',
  ).run(seasons);
  for (const actor of actors) {
    db.prepare(
      `UPDATE discipline_cases SET served=(
      SELECT count(*) FROM discipline_credits x WHERE x.case_id=discipline_cases.id AND x.kind='suspension'
    ) WHERE actor_kind=? AND actor_id=?`,
    ).run(actor.actor_kind, actor.actor_id);
    const pending = db
      .prepare(
        'SELECT 1 FROM discipline_cases WHERE actor_kind=? AND actor_id=? AND served<games LIMIT 1',
      )
      .get(actor.actor_kind, actor.actor_id);
    if (pending) {
      db.prepare(
        `DELETE FROM discipline_credits WHERE actor_kind=? AND actor_id=? AND kind='check'`,
      ).run(actor.actor_kind, actor.actor_id);
      db.prepare(
        'UPDATE discipline_cases SET checks=NULL,returned_at=NULL WHERE actor_kind=? AND actor_id=?',
      ).run(actor.actor_kind, actor.actor_id);
    } else {
      db.prepare(
        `UPDATE discipline_cases SET checks=min(15,(SELECT count(*) FROM discipline_credits x
        WHERE x.case_id=discipline_cases.id AND x.kind='check'))
        WHERE actor_kind=? AND actor_id=?`,
      ).run(actor.actor_kind, actor.actor_id);
    }
  }
}
