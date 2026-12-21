import type { DatabaseSync } from 'node:sqlite';
import { randomFor, randomInteger } from '#helpers/generation/selection';
import { weightedChoice } from '#helpers/random';

interface Candidate {
  id: string;
  seasonId: string;
  percentile: number;
}

// Limit the pool to ready overall reports in each league's top quartile.
const minimumPercentile = 75;

function scoutingCandidates(db: DatabaseSync): Candidate[] {
  return db
    .prepare(
      `WITH reported_seasons AS (
        SELECT id, row_number() OVER (PARTITION BY league_id ORDER BY number DESC) AS latest
        FROM seasons s WHERE schedule_published=1
        AND EXISTS(SELECT 1 FROM scouting_evaluations e WHERE e.season_id=s.id)
      )
      SELECT e.player_id AS id,e.season_id AS seasonId,
        json_extract(e.public_report,'$.total.percentile') AS percentile
      FROM scouting_evaluations e JOIN reported_seasons s ON s.id=e.season_id AND s.latest=1
      JOIN players p ON p.id=e.player_id AND p.public_known=1 AND p.retired=0
      WHERE json_extract(e.public_report,'$.total.status')='ready'
        AND json_type(e.public_report,'$.total.percentile') IN ('integer','real')
        AND percentile BETWEEN ? AND 100
      ORDER BY percentile DESC,e.player_id,e.season_id`,
    )
    .all(minimumPercentile) as unknown as Candidate[];
}

/** Fill empty lists or refresh all lists once after a season with eligible reports ends. */
export function updateCivicFavorites(db: DatabaseSync, completedSeasonId?: string) {
  if (completedSeasonId && !canRefresh(db, completedSeasonId)) return;
  const figures = db
    .prepare(
      `SELECT id FROM civic_figures f
      WHERE ? IS NOT NULL OR NOT EXISTS(SELECT 1 FROM civic_favorites WHERE figure_id=f.id)
      ORDER BY id`,
    )
    .all(completedSeasonId ?? null);
  if (!figures.length) return;
  const candidates = scoutingCandidates(db);
  if (completedSeasonId && !candidates.some(({ seasonId }) => seasonId === completedSeasonId))
    return;
  const distinct = new Map<string, number>();
  for (const { id, percentile } of candidates) {
    if (!distinct.has(id)) distinct.set(id, percentile);
  }
  if (distinct.size < 2) return;
  const ranked: (readonly [string, number])[] = [...distinct];
  const seed = Number(db.prepare('SELECT seed FROM city_economy_state').get()?.seed ?? 0);
  const clear = db.prepare('DELETE FROM civic_favorites WHERE figure_id=?');
  const insert = db.prepare(
    'INSERT INTO civic_favorites(figure_id,player_id,position) VALUES(?,?,?)',
  );
  for (const figure of figures) {
    const id = String(figure.id);
    const random = randomFor(seed, `civic/favorites/${id}/${completedSeasonId ?? 'initial'}`);
    const available = [...ranked];
    const count = randomInteger(random, 2, Math.min(4, available.length));
    if (completedSeasonId) clear.run(id);
    for (let position = 1; position <= count; position++) {
      const [first, ...rest] = available;
      const selected = weightedChoice([first, ...rest], random());
      insert.run(id, selected, position);
      available.splice(
        available.findIndex(([playerId]) => playerId === selected),
        1,
      );
    }
  }
  if (completedSeasonId)
    db.prepare('INSERT INTO civic_favorite_refreshes(season_id) VALUES(?)').run(completedSeasonId);
}

function canRefresh(db: DatabaseSync, seasonId: string): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM season_playoffs p WHERE p.season_id=? AND p.champion_team_id IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM civic_favorite_refreshes r WHERE r.season_id=p.season_id)`,
      )
      .get(seasonId),
  );
}
