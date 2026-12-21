import type { DatabaseSync } from 'node:sqlite';
import type { SimulatableRound } from '#models/admin';
import { inTransaction } from '#server/infrastructure/storage/database';
import { regularScheduleLength } from '#server/baseball/league/scheduling/schedule-repository';
import { calendarGameStart } from './season-publication.ts';
import { readCurrentSeasons, type StoredSeason } from './repository.ts';
import { finishPublicationCatchUp } from '#server/application/management/publication/requests';

function monthAt(instant: number, zone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
    })
      .formatToParts(instant)
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}`;
}

function groupFor(
  season: StoredSeason,
  seasons: readonly StoredSeason[],
): StoredSeason[] | undefined {
  if (!season.partnerSeasonId) return [season];
  const partner = seasons.find(({ id }) => id === season.partnerSeasonId);
  return partner?.partnerSeasonId === season.id ? [season, partner] : undefined;
}

function eligible(db: DatabaseSync, group: readonly StoredSeason[], instant: number): boolean {
  const first = group[0];
  const month = monthAt(instant, first.calendarTimeZone);
  if (
    group.some(
      (season) =>
        season.mode !== 'monthly' ||
        !season.schedulePublished ||
        season.calendarTimeZone !== first.calendarTimeZone ||
        season.openingDate !== first.openingDate ||
        JSON.parse(season.rules).monthlyCalendar !== 'recurring-v1',
    )
  )
    return false;
  const pending = group.map(
    (season) =>
      db.prepare('SELECT cutoff FROM league_catch_up WHERE season_id=?').get(season.id)?.cutoff,
  );
  if (pending.every((cutoff) => cutoff !== undefined && cutoff === pending[0])) return true;
  const next = new Date(`${month}-01T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  if (first.openingDate !== next.toISOString().slice(0, 7)) return false;
  return group.every(
    (season) =>
      !season.startedAt &&
      !db
        .prepare(
          `
    SELECT 1 FROM scheduled_games g LEFT JOIN league_game_runs r ON r.game_id=g.id
    WHERE (g.season_id=? OR g.away_season_id=?) AND (r.game_id IS NOT NULL OR g.phase <> 'regular') LIMIT 1
  `,
        )
        .get(season.id, season.id) &&
      !db.prepare('SELECT 1 FROM season_playoffs WHERE season_id=?').get(season.id),
  );
}

export function catchUpLeagues(db: DatabaseSync, instant: number): SimulatableRound[] {
  const seasons = readCurrentSeasons(db);
  return seasons.flatMap((season) => {
    const group = groupFor(season, seasons);
    return group && eligible(db, group, instant)
      ? [
          {
            leagueId: season.leagueId,
            leagueName: season.leagueName,
            seasonId: season.id,
            slate: 1,
          },
        ]
      : [];
  });
}

/** Move an unstarted next-month schedule as a single transaction. Current-month retries keep their schedule. */
export function prepareCatchUp(
  db: DatabaseSync,
  leagueId: string,
  seasonId: string,
  instant: number,
): { cutoff: number; leagueIds: string[]; seasonIds: string[] } {
  return inTransaction(db, () => {
    const seasons = readCurrentSeasons(db);
    const selected = seasons.find(
      (season) => season.leagueId === leagueId && season.id === seasonId,
    );
    const group = selected && groupFor(selected, seasons);
    if (!selected || !group || !eligible(db, group, instant))
      throw new Error('This monthly season is no longer available for catch-up.');
    const month = monthAt(instant, selected.calendarTimeZone);
    const pending = db
      .prepare('SELECT cutoff FROM league_catch_up WHERE season_id=?')
      .get(selected.id);
    if (pending)
      return {
        cutoff: Number(pending.cutoff),
        leagueIds: group.map((season) => season.leagueId),
        seasonIds: group.map((season) => season.id),
      };
    const updateSeason = db.prepare(
      'UPDATE seasons SET opening_date=? WHERE id=? AND opening_date=?',
    );
    const updateGame = db.prepare('UPDATE scheduled_games SET scheduled_at=? WHERE id=?');
    for (const season of group) {
      const total = regularScheduleLength(db, season.id);
      if (!total) throw new Error('The season has no regular schedule.');
      const moved = { ...season, openingDate: month };
      const games = db
        .prepare(
          "SELECT id, slate, slot, home_time_zone AS zone FROM scheduled_games WHERE season_id=? AND phase='regular'",
        )
        .all(season.id);
      for (const game of games)
        updateGame.run(
          calendarGameStart(moved, Number(game.slate), String(game.zone), total, Number(game.slot)),
          String(game.id),
        );
      if (Number(updateSeason.run(month, season.id, season.openingDate).changes) !== 1)
        throw new Error('The season calendar changed. Try again.');
    }
    const mark = db.prepare('INSERT INTO league_catch_up (season_id, cutoff) VALUES (?, ?)');
    for (const season of group) mark.run(season.id, instant);
    return {
      cutoff: instant,
      leagueIds: group.map((season) => season.leagueId),
      seasonIds: group.map((season) => season.id),
    };
  });
}

export function finishCatchUp(db: DatabaseSync, seasonIds: readonly string[]): void {
  inTransaction(db, () => {
    finishPublicationCatchUp(db, seasonIds);
  });
}

export function confirmedCatchUpCutoff(
  db: DatabaseSync,
  seasons: readonly StoredSeason[],
): number | undefined {
  const marks = seasons.map(
    (season) =>
      db.prepare('SELECT cutoff FROM league_catch_up WHERE season_id=?').get(season.id)?.cutoff,
  );
  if (marks.every((value) => value === undefined)) return undefined;
  if (marks.some((value) => typeof value !== 'number' || value !== marks[0]))
    throw new Error('Paired catch-up confirmations do not match.');
  return Number(marks[0]);
}
