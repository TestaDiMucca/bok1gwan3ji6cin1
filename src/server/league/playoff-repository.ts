import type { DatabaseSync } from 'node:sqlite';
import type { PlayoffBracket, PlayoffFormat, PlayoffSeed } from '#models/playoffs';
import { projectPlayoffs } from '#simulation/league/playoff-bracket';
import type { RegularSeasonDecision } from '#simulation/league/qualify-playoffs';
import { readPlayoffGames } from './schedule-repository.ts';

interface StoredPlayoffs {
  readonly seeds: readonly PlayoffSeed[];
  readonly championId: string | null;
}

export function readStoredPlayoffs(database: DatabaseSync, seasonId: string): StoredPlayoffs | undefined {
  const row = database.prepare('SELECT seeds, champion_team_id AS championId FROM season_playoffs WHERE season_id = ?').get(seasonId);
  if (!row) return undefined;
  return { seeds: JSON.parse(String(row.seeds)) as PlayoffSeed[], championId: row.championId as string | null };
}

export function readLeagueBracket(database: DatabaseSync, seasonId: string, format: PlayoffFormat): PlayoffBracket | null {
  const playoffs = readStoredPlayoffs(database, seasonId);
  if (!playoffs) return null;
  return projectPlayoffs(playoffs.seeds, format, readPlayoffGames(database, seasonId)).bracket;
}

export function seasonHasChampion(database: DatabaseSync, seasonId: string): boolean {
  return Boolean(database.prepare('SELECT 1 FROM season_playoffs WHERE season_id = ? AND champion_team_id IS NOT NULL').get(seasonId));
}

export function readRegularSeasonDecisions(database: DatabaseSync, seasonId: string): RegularSeasonDecision[] {
  const rows = database.prepare(`
    SELECT g.away_team_id AS awayId, g.home_team_id AS homeId, g.slate, g.calendar_slot AS slot,
           (g.away_season_id IS NOT NULL) AS shared,
           CASE WHEN r.game_id IS NULL THEN NULL
                WHEN run.home_runs > run.away_runs THEN g.home_team_id
                WHEN run.away_runs > run.home_runs THEN g.away_team_id END AS winnerId
    FROM season_schedule g
    LEFT JOIN league_game_results r ON r.game_id = g.id
    LEFT JOIN league_game_runs run ON run.game_id = r.game_id AND run.status = 'final'
    WHERE g.calendar_season_id = ? AND g.phase = 'regular' ORDER BY g.slate, g.calendar_slot
  `).all(seasonId);
  return rows.map((row) => {
    if (!row.winnerId) throw new Error(`Cannot seed playoffs with an unfinished regular-season game in slate ${row.slate}.`);
    const { shared, ...decision } = row;
    return { ...decision as unknown as RegularSeasonDecision, interleague: shared === 1 };
  });
}
