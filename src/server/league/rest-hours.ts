import type { DatabaseSync } from 'node:sqlite';

export function restingUntil(now: number, start: string | null, end: string | null) {
  if (!start || !end) return undefined;
  const startMinute = timeMinute(start);
  const endMinute = timeMinute(end);
  if (startMinute === endMinute) return undefined;
  const date = new Date(now);
  const minute = date.getUTCHours() * 60 + date.getUTCMinutes();
  const active =
    startMinute < endMinute
      ? minute >= startMinute && minute < endMinute
      : minute >= startMinute || minute < endMinute;
  if (!active) return undefined;
  const minutesToEnd = (endMinute - minute + 1440) % 1440 || 1440;
  return Math.floor(now / 60_000) * 60_000 + minutesToEnd * 60_000;
}

export function readRestingUntil(db: DatabaseSync, seasonId: string, now: number) {
  const row = db
    .prepare(
      `SELECT s.scheduling_mode AS mode,
       CASE WHEN l.rest_override=1 THEN l.rest_start_minute ELSE p.rest_start_minute END AS start,
       CASE WHEN l.rest_override=1 THEN l.rest_end_minute ELSE p.rest_end_minute END AS end
       FROM seasons s LEFT JOIN playback_settings p ON p.id=1
       LEFT JOIN league_playback_settings l ON l.league_id=s.league_id WHERE s.id=?`,
    )
    .get(seasonId) as { mode: string; start: number | null; end: number | null } | undefined;
  if (row?.mode !== 'constant' || row.start === null || row.end === null) return undefined;
  return restingUntil(now, formatTime(row.start), formatTime(row.end));
}

function timeMinute(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours! * 60 + minutes!;
}

function formatTime(minute: number) {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}
