import { readSeasonClubBranding } from '#server/baseball/league/history/season-branding';
import type { DatabaseSync } from 'node:sqlite';
import type { PlayoffBracket, PlayoffFormat, PlayoffSeed } from '#models/league/playoffs';
import { projectPlayoffs } from '#simulation/league/postseason/playoff-bracket';
import type { RegularSeasonDecision } from '#simulation/league/postseason/qualify-playoffs';
import { readPlayoffGames } from './schedule-repository.ts';

interface StoredPlayoffs {
  readonly seeds: readonly PlayoffSeed[];
  readonly championId: string | null;
}

export function readStoredPlayoffs(
  database: DatabaseSync,
  seasonId: string,
): StoredPlayoffs | undefined {
  const row = database
    .prepare(
      'SELECT seeds, champion_team_id AS championId FROM season_playoffs WHERE season_id = ?',
    )
    .get(seasonId);
  if (!row) return undefined;
  return {
    seeds: JSON.parse(String(row.seeds)) as PlayoffSeed[],
    championId: row.championId as string | null,
  };
}

export function readLeagueBracket(
  database: DatabaseSync,
  seasonId: string,
  format: PlayoffFormat,
): PlayoffBracket | null {
  const playoffs = readStoredPlayoffs(database, seasonId);
  if (!playoffs) return null;
  const seeds = playoffs.seeds.map((seed) => ({
    ...seed,
    team: { ...seed.team, ...readSeasonClubBranding(database, seasonId, seed.team.id) },
  }));
  return projectPlayoffs(seeds, format, readPlayoffGames(database, seasonId)).bracket;
}

export function seasonHasChampion(database: DatabaseSync, seasonId: string): boolean {
  return Boolean(
    database
      .prepare('SELECT 1 FROM season_playoffs WHERE season_id = ? AND champion_team_id IS NOT NULL')
      .get(seasonId),
  );
}

export function readRegularSeasonDecisions(
  database: DatabaseSync,
  seasonId: string,
  completedOnly = false,
): RegularSeasonDecision[] {
  const rows = database
    .prepare(
      `
    SELECT g.away_team_id AS awayId, g.home_team_id AS homeId, g.slate, g.calendar_slot AS slot,
           (g.away_season_id IS NOT NULL) AS shared,
           CASE d.winner WHEN 'home' THEN g.home_team_id WHEN 'away' THEN g.away_team_id END AS winnerId
    FROM season_schedule g
    LEFT JOIN decided_league_games d ON d.game_id = g.id
    WHERE g.calendar_season_id = ? AND g.phase = 'regular' ${completedOnly ? 'AND d.winner IS NOT NULL' : ''} ORDER BY g.slate, g.calendar_slot
  `,
    )
    .all(seasonId);
  return rows.map((row) => {
    if (!row.winnerId)
      throw new Error(
        `Cannot seed playoffs with an unfinished regular-season game in slate ${row.slate}.`,
      );
    const { shared, ...decision } = row;
    return { ...(decision as unknown as RegularSeasonDecision), interleague: shared === 1 };
  });
}
