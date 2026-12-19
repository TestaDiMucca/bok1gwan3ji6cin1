import type { DatabaseSync } from 'node:sqlite';
import { randomFor } from '#helpers/generation/selection';
import { weightedChoice } from '#helpers/random';

// Niche shared interests make a figure more likely to be selected.
const interestAffinity = { veryCommon: 1, common: 2, rare: 4, veryRare: 6, imported: 1 } as const;
// Let a player stop selecting figures even when shared interests exist.
const stopWeight = 12;
// Limit each player's list to four distinct figures.
const maximumFavorites = 4;

interface Figure {
  readonly id: string;
  readonly interests: readonly string[];
}
export interface PlayerCivicFavorite {
  readonly id: string;
  readonly affinity: number;
}
type Rarity = keyof typeof interestAffinity;

export function selectPlayerCivicFavorites(
  playerId: string,
  interests: readonly string[],
  figures: readonly Figure[],
  rarities: ReadonlyMap<string, Rarity>,
  seed: number,
  cycle: string,
): PlayerCivicFavorite[] {
  const shared = new Set(interests);
  const available = figures.flatMap(({ id, interests: figureInterests }) => {
    const affinity = [...new Set(figureInterests)].reduce(
      (sum, interest) =>
        sum + (shared.has(interest) ? interestAffinity[rarities.get(interest) ?? 'imported'] : 0),
      0,
    );
    return affinity > 0 ? [{ id, affinity }] : [];
  });
  const random = randomFor(seed, `player/civic-favorites/${playerId}/${cycle}`);
  const favorites: PlayerCivicFavorite[] = [];
  while (available.length && favorites.length < maximumFavorites) {
    const selected = weightedChoice<PlayerCivicFavorite | null>(
      [[null, stopWeight], ...available.map((figure) => [figure, figure.affinity] as const)],
      random(),
    );
    if (!selected) break;
    favorites.push(selected);
    available.splice(available.indexOf(selected), 1);
  }
  return favorites.sort((a, b) => b.affinity - a.affinity);
}

export function readPlayerCivicFavorites(db: DatabaseSync, playerId: string) {
  return db
    .prepare(
      `SELECT f.id,f.name FROM player_civic_favorites p
    JOIN civic_figures f ON f.id=p.figure_id WHERE p.player_id=? ORDER BY p.position`,
    )
    .all(playerId)
    .map((row) => ({ id: String(row.id), name: String(row.name) }));
}

/** Initialize new players without changing existing choices. */
export function initializePlayerCivicFavorites(db: DatabaseSync, ids: readonly string[]) {
  if (
    ids.length &&
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name='player_civic_favorites'").get()
  )
    writeFavorites(db, 'initial', ids);
}

/** Recheck all players once when a season finishes. */
export function refreshPlayerCivicFavorites(db: DatabaseSync, seasonId: string) {
  if (
    !db
      .prepare('SELECT 1 FROM season_playoffs WHERE season_id=? AND champion_team_id IS NOT NULL')
      .get(seasonId)
  )
    return;
  if (db.prepare('SELECT 1 FROM player_civic_refreshes WHERE season_id=?').get(seasonId)) return;
  writeFavorites(db, seasonId);
  db.prepare('INSERT INTO player_civic_refreshes(season_id) VALUES(?)').run(seasonId);
}

/** Backfill existing players when the feature is introduced or figures are first generated. */
export function backfillPlayerCivicFavorites(db: DatabaseSync) {
  writeFavorites(db, 'initial');
}

function writeFavorites(db: DatabaseSync, cycle: string, ids?: readonly string[]) {
  const figures = db
    .prepare('SELECT id,interests FROM civic_figures ORDER BY id')
    .all()
    .map((row) => ({
      id: String(row.id),
      interests: JSON.parse(String(row.interests)) as string[],
    }));
  if (!figures.length) return;
  const rarities = new Map(
    db
      .prepare('SELECT id,rarity FROM world_interests')
      .all()
      .map((row) => [String(row.id), row.rarity as Rarity]),
  );
  const seed = Number(db.prepare('SELECT seed FROM city_economy_state').get()?.seed ?? 0);
  const players =
    db.prepare(`SELECT id,CASE WHEN json_type(player,'$.interests')='array' THEN json_extract(player,'$.interests') END AS interests FROM players
    ${ids ? 'WHERE id IN (SELECT value FROM json_each(?))' : ''} ORDER BY id`);
  const clear = db.prepare('DELETE FROM player_civic_favorites WHERE player_id=?');
  const insert = db.prepare(
    'INSERT INTO player_civic_favorites(player_id,figure_id,position,affinity) VALUES(?,?,?,?)',
  );
  for (const row of players.iterate(...(ids ? [JSON.stringify(ids)] : []))) {
    const id = String(row.id);
    const interests = row.interests ? (JSON.parse(String(row.interests)) as string[]) : [];
    const favorites = selectPlayerCivicFavorites(id, interests, figures, rarities, seed, cycle);
    clear.run(id);
    favorites.forEach((figure, index) => insert.run(id, figure.id, index + 1, figure.affinity));
  }
}
