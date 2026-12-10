import type { DatabaseSync } from 'node:sqlite';
import type { PublicationOptions, PublicationChoice } from '#models/season-publication';
import { requestedOpeningDate } from '#helpers/calendar/publication-period';
import { readDraft, previewDraft } from '#server/management/leagues/drafts';
import { readWorld } from '#server/management/world/world';
import { readPublication } from './requests.ts';
import { readRetractableSeason } from './retraction.ts';
import { readSeason } from '#server/league/repository';

export function publicationOptions(
  db: DatabaseSync,
  leagueId: string,
  now: number,
): PublicationOptions {
  const { draft } = readDraft(db, leagueId),
    timeZone = readWorld(db).timeZone;
  const choices: PublicationChoice[] =
    draft.mode === 'constant'
      ? []
      : (['current', 'next'] as const).map((period) => {
          try {
            return {
              period,
              openingDate: requestedOpeningDate(
                draft.mode as 'monthly' | 'real-time',
                period,
                now,
                timeZone,
                draft.openingDate,
              ),
              valid: true,
            };
          } catch {
            return { period, openingDate: '', valid: false };
          }
        });
  const retractable = readRetractableSeason(db, leagueId);
  return {
    mode: draft.mode,
    timeZone,
    choices,
    publication: readPublication(db, leagueId),
    nextGame: nextScheduledGame(db, leagueId),
    retractable: retractable
      ? {
          seasonId: retractable.seasonId,
          season: retractable.season,
          partnerLeagueId: retractable.partnerLeagueId,
        }
      : null,
  };
}

function nextScheduledGame(db: DatabaseSync, leagueId: string): PublicationOptions['nextGame'] {
  const season = readSeason(db, leagueId);
  if (!season) return null;
  const ids = [season.id, season.partnerSeasonId ?? season.id];
  const row = db
    .prepare(
      `SELECT g.scheduled_at AS scheduledAt,g.home_time_zone AS timeZone
    FROM scheduled_games g LEFT JOIN league_game_results r ON r.game_id=g.id
    WHERE (g.season_id IN (?,?) OR g.away_season_id IN (?,?)) AND r.game_id IS NULL
    ORDER BY g.scheduled_at,g.slate,g.id LIMIT 1`,
    )
    .get(...ids, ...ids);
  return row
    ? {
        scheduledAt: row.scheduledAt === null ? null : Number(row.scheduledAt),
        timeZone: String(row.timeZone),
      }
    : null;
}
export function previewPublication(db: DatabaseSync, id: string, now: number) {
  const options = publicationOptions(db, id, now);
  const opening =
    options.choices.find((c) => c.period === 'next' && c.valid)?.openingDate ??
    options.choices.find((c) => c.valid)?.openingDate;
  return { ...previewDraft(db, id, now, opening), calendar: options };
}
