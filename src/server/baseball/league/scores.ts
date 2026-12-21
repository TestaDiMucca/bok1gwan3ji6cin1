import type { DatabaseSync } from 'node:sqlite';
import type { LeagueScoreSlates } from '#models/league/league';
import { readCurrentSeasons, readLeagueDirectory } from './repository.ts';
import { readSlate } from './scheduling/schedule-repository.ts';

/** Read the current slate once per league without loading full league overviews. */
export function readScores(
  db: DatabaseSync,
  failed: (id: string) => boolean,
  now: number,
  paused: boolean,
  includePrevious = false,
) {
  const leagues = readLeagueDirectory(db, failed, now, paused, false);
  const seasons = new Map(readCurrentSeasons(db).map((season) => [season.leagueId, season]));
  const slates: Record<string, LeagueScoreSlates> = {};
  for (const league of leagues) {
    const season = seasons.get(league.id);
    const progress = league.season.progress;
    if (!season?.schedulePublished || !progress) continue;
    const current = readSlate(db, season.id, progress.slate, now, true);
    slates[league.id] =
      progress.state === 'complete'
        ? { previous: current }
        : {
            upcoming: current,
            previous:
              (includePrevious || !current) && progress.slate > 1
                ? readSlate(db, season.id, progress.slate - 1, now, true)
                : undefined,
          };
  }
  return { leagues, slates };
}
