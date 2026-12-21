import type { DatabaseSync } from 'node:sqlite';
import { randomFor, pick } from '#helpers/generation/selection';
import { readCities } from '#server/world/cities/repository';
import { civicDay } from './calendar.ts';
import { generateCivicFigure } from './templates.ts';
import { updateCivicFavorites } from './favorites.ts';
import { initializePlayerCivicFavorites } from './player-favorites.ts';
import { afterDays } from './calendar.ts';

export function civicMonth(now: number) {
  const day = civicDay(now);
  return Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
}

export function monthDay(month: number) {
  return `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, '0')}-01`;
}

/** Preserve only the evidence needed by a game that can still be prepared in the past. */
export function removeCivicFigure(
  db: DatabaseSync,
  id: string,
  now: number,
  exportTemplate: boolean,
) {
  const figure = db.prepare('SELECT * FROM civic_figures WHERE id=?').get(id);
  if (!figure) return;
  if (exportTemplate && figure.locked) {
    const world = db.prepare('SELECT world_id,lineage FROM world_identity WHERE id=1').get()!;
    const origin = figure.template_origin
      ? JSON.parse(String(figure.template_origin))
      : figure.source_player_id
        ? {
            worldId: world.world_id,
            lineage: world.lineage,
            playerId: figure.source_player_id ?? null,
          }
        : null;
    const templateId = String(figure.template_id ?? `${world.world_id}/${world.lineage}/${id}`);
    const payload = {
      id: templateId,
      version: 1,
      name: figure.name,
      gender: figure.gender,
      portrait: JSON.parse(String(figure.portrait)),
      interests: JSON.parse(String(figure.interests)),
      influence: figure.influence,
      origin,
      updatedAt: now,
    };
    db.prepare(
      `INSERT INTO civic_template_outbox(id,payload,created_at) VALUES(?,?,?)
      ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,created_at=excluded.created_at`,
    ).run(templateId, JSON.stringify(payload), now);
  }
  const pending = db
    .prepare(
      `SELECT 1 FROM season_schedule g LEFT JOIN league_game_runs r ON r.game_id=g.id
    WHERE r.game_id IS NULL AND g.scheduled_at IS NOT NULL AND g.scheduled_at<=? LIMIT 1`,
    )
    .get(now);
  if (pending) {
    const visits = db
      .prepare(
        `SELECT city_id AS city,arrival,coalesce(departure,?) AS departure
      FROM civic_visits WHERE figure_id=?`,
      )
      .all(afterDays(civicDay(now), 1), id);
    const favorites = db
      .prepare('SELECT player_id FROM civic_favorites WHERE figure_id=?')
      .all(id)
      .map((row) => row.player_id);
    db.prepare('INSERT OR REPLACE INTO civic_visit_evidence VALUES(?,?,?,?,?,?)').run(
      id,
      String(figure.name),
      Number(figure.influence),
      JSON.stringify(visits),
      JSON.stringify(favorites),
      now,
    );
  }
  const affected = db
    .prepare('SELECT player_id FROM player_civic_favorites WHERE figure_id=?')
    .all(id)
    .map((row) => String(row.player_id));
  if (figure.source_player_id)
    db.prepare(
      "UPDATE player_career_links SET career='retired' WHERE player_id=? AND career='civic'",
    ).run(figure.source_player_id);
  db.prepare('DELETE FROM civic_figures WHERE id=?').run(id);
  initializePlayerCivicFavorites(db, affected);
}

/** Process one month per transaction. Receipts make retries and skipped months deterministic. */
export function advanceCivicPopulation(db: DatabaseSync, now: number) {
  db.exec(`DELETE FROM civic_visit_evidence WHERE NOT EXISTS(
    SELECT 1 FROM season_schedule g LEFT JOIN league_game_runs r ON r.game_id=g.id
    WHERE r.game_id IS NULL AND g.scheduled_at IS NOT NULL AND g.scheduled_at<civic_visit_evidence.departed_at
  )`);
  const state = db.prepare('SELECT last_month FROM civic_lifecycle WHERE id=1').get()!;
  const month = Number(state.last_month) + 1;
  if (month > civicMonth(now)) return;
  const settings = db.prepare('SELECT civic_min,civic_max FROM world_settings WHERE id=1').get()!;
  const min = Number(settings.civic_min),
    max = Number(settings.civic_max);
  const seed = Number(db.prepare('SELECT seed FROM city_economy_state').get()?.seed ?? 0);
  let count = Number(db.prepare('SELECT count(*) AS n FROM civic_figures').get()!.n);
  if (min < max) {
    const figures = db
      .prepare(
        `SELECT id FROM civic_figures WHERE starred=0
      AND (protected_until IS NULL OR protected_until<=?) ORDER BY id`,
      )
      .all(monthDay(month));
    for (const { id } of figures) {
      if (count <= min) break;
      const chance = 0.1 * Math.min(1, (count - min) / (max - min));
      if (randomFor(seed, `civic/departure/${id}/${month}`)() < chance) {
        removeCivicFigure(db, String(id), now, true);
        count--;
      }
    }
    const midpoint = (min + max) / 2;
    if (
      count < midpoint &&
      count < max &&
      randomFor(seed, `civic/arrival/${month}`)() <
        Math.min(1, (midpoint - count) / (midpoint - min))
    ) {
      const cities = readCities(db).sort((a, b) => a.id.localeCompare(b.id));
      if (cities.length) {
        const city = pick(cities, randomFor(seed, `civic/home/${month}`));
        generateCivicFigure(db, seed, `civic-month-${month}`, city, monthDay(month));
        updateCivicFavorites(db);
      }
    }
  }
  db.prepare('INSERT OR IGNORE INTO civic_month_reviews VALUES(?)').run(month);
  db.prepare('UPDATE civic_lifecycle SET last_month=? WHERE id=1').run(month);
}

export function hasPendingCivicMonth(db: DatabaseSync, now: number) {
  return (
    Number(db.prepare('SELECT last_month FROM civic_lifecycle WHERE id=1').get()?.last_month) <
    civicMonth(now)
  );
}
