import type { DatabaseSync } from 'node:sqlite';
import type { SeasonPreset } from '#models/league/league';
import { seasonFormat } from '#simulation/league/season-format';

/** Published schedules determine the actual count, including seasons with byes. */
export function seasonGameCount(db: DatabaseSync, seasonId: string, preset: SeasonPreset): number {
  const clubs = Number(
    db.prepare('SELECT count(*) AS n FROM season_clubs WHERE season_id=?').get(seasonId)?.n ?? 0,
  );
  if (!clubs || clubs % 2 === 0) return seasonFormat(preset).gamesPerClub;
  const games = Number(
    db
      .prepare(
        "SELECT count(*) AS n FROM season_schedule WHERE calendar_season_id=? AND phase='regular'",
      )
      .get(seasonId)?.n ?? 0,
  );
  return clubs && games ? (games * 2) / clubs : seasonFormat(preset).gamesPerClub;
}
