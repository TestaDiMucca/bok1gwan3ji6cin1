import type { DatabaseSync } from 'node:sqlite';
import type { PlayerSeasonStats } from '#models/league-stats';
import { readPlayerStats } from './stats-repository.ts';

export function createLeaderboardReader(database: DatabaseSync) {
  const revision = database.prepare(`
    SELECT count(*) AS finals, max(r.completed_at) AS latest
    FROM season_schedule g JOIN league_game_results r ON r.game_id = g.id
    WHERE g.calendar_season_id = ? AND g.phase = 'regular'
  `);
  const cachedSeasons = new Map<string, { finals: number; latest: number | null; players: PlayerSeasonStats[] }>();

  return (seasonId: string): readonly PlayerSeasonStats[] => {
    // The write worker can publish finals while this request reads batting and pitching.
    database.exec('BEGIN');
    try {
      const { finals, latest } = revision.get(seasonId) as { finals: number; latest: number | null };
      const cached = cachedSeasons.get(seasonId);
      if (cached?.finals === finals && cached.latest === latest) return cached.players;
      const players = readPlayerStats(database, seasonId);
      cachedSeasons.set(seasonId, { finals, latest, players });
      return players;
    } finally {
      database.exec('ROLLBACK');
    }
  };
}
