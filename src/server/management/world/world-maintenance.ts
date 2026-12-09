import { captureReseededBranding } from '#server/league/history/season-branding';
import { captureBranding, restoreBranding } from '#server/management/artwork/preserve-artwork';
import type { DatabaseSync } from 'node:sqlite';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { leaguePresets, type SeasonPreset } from '#models/league/league';
import { provisionStandaloneLeague, readCurrentSeasons } from '#server/league/repository';
import { inTransaction } from '#server/storage/database';
import { conflict, invalid } from '#server/management/errors';

export function resetCurrentSeasons(db: DatabaseSync, now: number) {
  const seasons = readCurrentSeasons(db).filter(({ schedulePublished }) => schedulePublished);
  if (seasons.length === 0) conflict('There are no published seasons to reset.');
  const ids = seasons.map(({ id }) => id);
  if (seasons.some(({ partnerSeasonId }) => partnerSeasonId && !ids.includes(partnerSeasonId))) {
    conflict(
      'A current season shares games with an archived season. Reseed the leagues to clear both histories.',
    );
  }
  const placeholders = ids.map(() => '?').join(',');
  const games = `SELECT id FROM scheduled_games WHERE season_id IN (${placeholders}) OR away_season_id IN (${placeholders})`;
  const { engine, scorerVersion, tuningProfile } = currentSeasonEngine;
  return inTransaction(db, () => {
    db.prepare(
      `DELETE FROM club_injuries WHERE originating_game_id IN (${games}) OR club_id IN (
      SELECT team_id FROM season_clubs WHERE season_id IN (${placeholders}))`,
    ).run(...ids, ...ids, ...ids);
    for (const table of ['league_game_events', 'league_game_results', 'league_game_runs']) {
      db.prepare(`DELETE FROM ${table} WHERE game_id IN (${games})`).run(...ids, ...ids);
    }
    db.prepare(`DELETE FROM season_playoffs WHERE season_id IN (${placeholders})`).run(...ids);
    db.prepare(`DELETE FROM league_clock WHERE season_id IN (${placeholders})`).run(...ids);
    db.prepare(`DELETE FROM scheduled_games WHERE phase='postseason' AND id IN (${games})`).run(
      ...ids,
      ...ids,
    );
    db.prepare(
      `UPDATE seasons SET engine=?, scorer_version=?, tuning_profile=?, started_at=NULL,
      published_at=CASE WHEN scheduling_mode='constant' THEN ? ELSE published_at END WHERE id IN (${placeholders})`,
    ).run(engine, scorerVersion, tuningProfile, now, ...ids);
    return seasons.length;
  });
}

export function reseedLeagues(db: DatabaseSync, seed: number, preset: SeasonPreset) {
  return inTransaction(db, () => {
    const branding = captureBranding(db);
    db.exec(`
      DELETE FROM club_injuries;
      DELETE FROM league_game_events;
      DELETE FROM league_game_results;
      DELETE FROM league_game_runs;
      DELETE FROM season_playoffs;
      DELETE FROM league_clock;
      DELETE FROM scheduled_games;
      DELETE FROM season_club_branding;
      DELETE FROM season_league_branding;
      DELETE FROM season_clubs;
      DELETE FROM season_divisions;
      UPDATE seasons SET partner_season_id=NULL;
      DELETE FROM seasons;
      DELETE FROM league_drafts;
      DELETE FROM roster_players;
      DELETE FROM teams;
      DELETE FROM divisions;
      DELETE FROM leagues;
    `);
    for (const league of leaguePresets) provisionStandaloneLeague(db, { league, seed, preset });
    restoreBranding(db, branding);
    captureReseededBranding(db);
    return leaguePresets.length;
  });
}

export function readReseedSelection(
  seed: unknown,
  preset: unknown,
): { seed: number; preset: SeasonPreset } {
  if (typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
    invalid('Enter a seed between 0 and 4294967295.');
  }
  if (preset !== 'short' && preset !== 'full') invalid('Choose a short or full season.');
  return { seed, preset };
}
