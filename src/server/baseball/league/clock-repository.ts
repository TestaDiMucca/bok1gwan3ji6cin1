import type { DatabaseSync } from 'node:sqlite';
import type { LeagueProgress } from '#models/league/league';
import { readRestingUntil } from './rest-hours.ts';

export interface LeagueClock {
  slate: number;
  resumeAt: number;
}

export function readClock(database: DatabaseSync, seasonId: string): LeagueClock | undefined {
  return database
    .prepare('SELECT slate, resume_at AS resumeAt FROM league_clock WHERE season_id = ?')
    .get(seasonId) as LeagueClock | undefined;
}

export function readProgress(
  database: DatabaseSync,
  seasonId: string,
  completedSlate: number | null,
  now = Date.now(),
): LeagueProgress {
  const clock = readClock(database, seasonId);
  if (completedSlate !== null) return { state: 'complete', slate: completedSlate };
  const slate = clock?.slate ?? 1;
  const row = database
    .prepare(
      `
    SELECT count(r.game_id) AS started, count(CASE WHEN r.status='live' THEN 1 END) AS active,
           min(CASE WHEN r.game_id IS NULL THEN g.scheduled_at END) AS nextStart
    FROM season_schedule g LEFT JOIN league_game_runs r ON g.id = r.game_id
    WHERE g.calendar_season_id = ? AND g.slate = ?
  `,
    )
    .get(seasonId, slate);
  const nextStart = row?.nextStart;
  if (Number(row?.active) > 0)
    return {
      state: 'live',
      slate,
      resumeAt: typeof nextStart === 'number' && nextStart > now ? nextStart : undefined,
    };
  const restEnd = readRestingUntil(database, seasonId, now);
  if (restEnd !== undefined) return { state: 'resting', slate, resumeAt: restEnd };
  if (Number(row?.started) > 0) return { state: 'live', slate };
  if (clock && clock.resumeAt > now) return { state: 'break', slate, resumeAt: clock.resumeAt };
  return {
    state: 'scheduled',
    slate,
    resumeAt: typeof nextStart === 'number' && nextStart > now ? nextStart : undefined,
  };
}
