import type { DatabaseSync } from 'node:sqlite';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { openOffseason } from '#server/baseball/offseason/windows/repository';

/** Shared small-world setup for market integration tests and the development simulator. */
export function createMarketFixture(
  directory?: string,
  seed = 71,
  options: { readonly stableCityIds?: boolean } = {},
) {
  const db = openLeagueDatabase(directory);
  initializeLeague(db, {
    seed,
    preset: 'short',
    ...(options.stableCityIds && { stableCityIds: true, calendarTimeZone: 'UTC' }),
  });
  return db;
}

export function seedCompletedMarketSeason(db: DatabaseSync, leagueId = 'continental') {
  const season = db
    .prepare('SELECT id FROM seasons WHERE league_id=? ORDER BY number DESC LIMIT 1')
    .get(leagueId);
  if (!season) throw new Error(`The ${leagueId} fixture league has no season.`);
  const existing = db.prepare('SELECT 1 FROM season_playoffs WHERE season_id=?').get(season.id);
  if (!existing) {
    const team = db
      .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id LIMIT 1')
      .get(season.id);
    if (!team) throw new Error(`The ${leagueId} fixture season has no clubs.`);
    db.prepare(
      "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,'[]',?)",
    ).run(season.id, team.team_id);
  }
  return String(season.id);
}

/** Direct fixture entry point used by tests. Runtime runs open this boundary through the writer. */
export function openCompletedMarketSeason(db: DatabaseSync, leagueId = 'continental', now = 0) {
  const seasonId = seedCompletedMarketSeason(db, leagueId);
  inTransaction(db, () => openOffseason(db, seasonId, now));
  return seasonId;
}
