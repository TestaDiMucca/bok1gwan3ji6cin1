import type { DatabaseSync } from 'node:sqlite';
import {
  playbackLimits,
  type LeaguePlaybackEntry,
  type LeaguePlaybackPacing,
  type EffectiveLeaguePlayback,
  type LeaguePlaybackSettings,
  type PlaybackPacing,
  type PlaybackSettings,
} from '#models/admin';
import { inTransaction } from '#server/infrastructure/storage/database';
import { conflict, invalid, missing, object } from './errors.ts';

const leagueSettings = `SELECT l.id, l.name, p.league_pitch_ms AS leaguePitchMs, p.round_pause_ms AS roundPauseMs,
  coalesce((SELECT s.scheduling_mode='constant' FROM seasons s WHERE s.league_id=l.id ORDER BY s.number DESC LIMIT 1),0) AS constant,
  coalesce(p.rest_override,0) AS restOverride,p.rest_start_minute AS restStartMinute,p.rest_end_minute AS restEndMinute,
  coalesce(p.revision, 0) AS revision FROM leagues l LEFT JOIN league_playback_settings p ON p.league_id=l.id WHERE l.archived=0`;

export function listLeaguePlaybackSettings(db: DatabaseSync): LeaguePlaybackEntry[] {
  return db
    .prepare(`${leagueSettings} ORDER BY l.name, l.id`)
    .all()
    .map((row) => ({
      ...row,
      constant: Boolean(row.constant),
      restOverride: Boolean(row.restOverride),
      restStart: formatRestTime(row.restStartMinute as number | null),
      restEnd: formatRestTime(row.restEndMinute as number | null),
    })) as unknown as LeaguePlaybackEntry[];
}

export function effectiveLeaguePlayback(
  db: DatabaseSync,
  id: string,
  defaults: LeaguePlaybackPacing & { restStart?: string | null; restEnd?: string | null },
): EffectiveLeaguePlayback {
  const settings = db
    .prepare(
      'SELECT league_pitch_ms AS leaguePitchMs, round_pause_ms AS roundPauseMs, rest_override AS restOverride, rest_start_minute AS start, rest_end_minute AS end FROM league_playback_settings WHERE league_id=?',
    )
    .get(id) as (LeaguePlaybackSettings & { start: number | null; end: number | null }) | undefined;
  return {
    leaguePitchMs: settings?.leaguePitchMs ?? defaults.leaguePitchMs,
    roundPauseMs: settings?.roundPauseMs ?? defaults.roundPauseMs,
    restStart: settings?.restOverride ? formatRestTime(settings.start) : defaults.restStart,
    restEnd: settings?.restOverride ? formatRestTime(settings.end) : defaults.restEnd,
  };
}

export function readPlaybackSettings(db: DatabaseSync, defaults: PlaybackPacing): PlaybackSettings {
  const settings = db
    .prepare(
      `SELECT max(1000, league_pitch_ms) AS leaguePitchMs, max(1000, round_pause_ms) AS roundPauseMs,
    max(1000, exhibition_pitch_ms) AS exhibitionPitchMs, warmup_ms AS warmupMs, wrapup_ms AS wrapupMs,
    rest_start_minute AS restStartMinute, rest_end_minute AS restEndMinute, revision FROM playback_settings WHERE id=1`,
    )
    .get() as
    | (PlaybackPacing & {
        restStartMinute: number | null;
        restEndMinute: number | null;
        revision: number;
      })
    | undefined;
  return settings
    ? {
        ...settings,
        restStart: formatRestTime(settings.restStartMinute),
        restEnd: formatRestTime(settings.restEndMinute),
      }
    : { ...defaults, restStart: null, restEnd: null, revision: 0 };
}

export function parsePlaybackSettings(input: unknown): PlaybackSettings {
  const body = object(input);
  return {
    revision: settingsRevision(body.revision),
    leaguePitchMs: duration(body.leaguePitchMs, 'leaguePitchMs', 'League pitch delay'),
    roundPauseMs: duration(body.roundPauseMs, 'roundPauseMs', 'Round break'),
    exhibitionPitchMs: duration(
      body.exhibitionPitchMs,
      'exhibitionPitchMs',
      'Exhibition pitch delay',
    ),
    warmupMs: duration(body.warmupMs ?? 10000, 'warmupMs', 'Warmup'),
    wrapupMs: duration(body.wrapupMs ?? 2000, 'wrapupMs', 'Wrap-up'),
    ...parseRestHours(body.restStart, body.restEnd),
  };
}

function parseRestHours(start: unknown, end: unknown) {
  if ((start == null || start === '') && (end == null || end === ''))
    return { restStart: null, restEnd: null };
  const startMinute = parseRestTime(start);
  const endMinute = parseRestTime(end);
  if (startMinute === endMinute) invalid('Rest start and end times must be different.');
  return { restStart: formatRestTime(startMinute), restEnd: formatRestTime(endMinute) };
}

function parseRestTime(value: unknown) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))
    invalid('Enter both rest times in 24-hour format.');
  const [hours, minutes] = value.split(':').map(Number);
  return hours! * 60 + minutes!;
}

function formatRestTime(minute: number | null) {
  if (minute === null) return null;
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

function restTimeMinute(value: string | null) {
  return value === null ? null : parseRestTime(value);
}

export function parseLeaguePlaybackSettings(input: unknown): LeaguePlaybackSettings {
  const body = object(input);
  if (body.restOverride !== undefined && typeof body.restOverride !== 'boolean')
    invalid('Choose whether to override the rest window.');
  const restOverride = body.restOverride === true;
  return {
    revision: settingsRevision(body.revision),
    restOverride,
    ...(restOverride
      ? parseRestHours(body.restStart, body.restEnd)
      : { restStart: null, restEnd: null }),
    leaguePitchMs:
      body.leaguePitchMs === null
        ? null
        : duration(body.leaguePitchMs, 'leaguePitchMs', 'League pitch delay'),
    roundPauseMs:
      body.roundPauseMs === null
        ? null
        : duration(body.roundPauseMs, 'roundPauseMs', 'Round break'),
  };
}

function settingsRevision(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    invalid('Reload the settings and try again.');
  return value;
}

function duration(value: unknown, key: keyof PlaybackPacing, name: string) {
  const { min, max } = playbackLimits[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    invalid(`${name} must be between ${min / 1000} and ${max / 1000} seconds.`);
  }
  return value;
}

export function saveLeaguePlaybackSettings(
  db: DatabaseSync,
  id: string,
  settings: LeaguePlaybackSettings,
): LeaguePlaybackEntry {
  return inTransaction(db, () => {
    const league = db.prepare(`${leagueSettings} AND l.id=?`).get(id) as
      LeaguePlaybackEntry | undefined;
    if (!league) missing('League not found.');
    if (league.revision !== settings.revision) conflict();
    const { leaguePitchMs, roundPauseMs, revision, restOverride, restStart, restEnd } = settings;
    db.prepare(
      `INSERT INTO league_playback_settings(league_id,league_pitch_ms,round_pause_ms,revision,rest_override,rest_start_minute,rest_end_minute) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(league_id) DO UPDATE SET league_pitch_ms=excluded.league_pitch_ms, round_pause_ms=excluded.round_pause_ms, revision=excluded.revision,
      rest_override=excluded.rest_override,rest_start_minute=excluded.rest_start_minute,rest_end_minute=excluded.rest_end_minute`,
    ).run(
      id,
      leaguePitchMs,
      roundPauseMs,
      revision + 1,
      Number(restOverride ?? false),
      restTimeMinute(restStart ?? null),
      restTimeMinute(restEnd ?? null),
    );
    return { ...league, ...settings, revision: revision + 1 };
  });
}

export function savePlaybackSettings(
  db: DatabaseSync,
  settings: PlaybackSettings,
): PlaybackSettings {
  const { leaguePitchMs, roundPauseMs, exhibitionPitchMs, warmupMs, wrapupMs, revision } = settings;
  const values = [
    leaguePitchMs,
    roundPauseMs,
    exhibitionPitchMs,
    warmupMs,
    wrapupMs,
    restTimeMinute(settings.restStart),
    restTimeMinute(settings.restEnd),
  ] as const;
  const update =
    revision === 0
      ? db
          .prepare(
            'INSERT INTO playback_settings(id,league_pitch_ms,round_pause_ms,exhibition_pitch_ms,warmup_ms,wrapup_ms,rest_start_minute,rest_end_minute,revision) VALUES (1,?,?,?,?,?,?,?,1) ON CONFLICT(id) DO NOTHING',
          )
          .run(...values)
      : db
          .prepare(
            `UPDATE playback_settings SET league_pitch_ms=?, round_pause_ms=?, exhibition_pitch_ms=?, warmup_ms=?, wrapup_ms=?, rest_start_minute=?, rest_end_minute=?, revision=revision+1
      WHERE id=1 AND revision=?`,
          )
          .run(...values, revision);
  if (!update.changes) conflict();
  return { ...settings, revision: revision + 1 };
}
