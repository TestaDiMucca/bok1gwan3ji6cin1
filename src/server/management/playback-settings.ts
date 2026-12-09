import type { DatabaseSync } from 'node:sqlite';
import {
  playbackLimits,
  type LeaguePlaybackEntry,
  type LeaguePlaybackPacing,
  type LeaguePlaybackSettings,
  type PlaybackPacing,
  type PlaybackSettings,
} from '#models/admin';
import { inTransaction } from '#server/storage/database';
import { conflict, invalid, missing, object } from './errors.ts';

const leagueSettings = `SELECT l.id, l.name, p.league_pitch_ms AS leaguePitchMs, p.round_pause_ms AS roundPauseMs,
  coalesce(p.revision, 0) AS revision FROM leagues l LEFT JOIN league_playback_settings p ON p.league_id=l.id WHERE l.archived=0`;

export function listLeaguePlaybackSettings(db: DatabaseSync): LeaguePlaybackEntry[] {
  return db
    .prepare(`${leagueSettings} ORDER BY l.name, l.id`)
    .all() as unknown as LeaguePlaybackEntry[];
}

export function effectiveLeaguePlayback(
  db: DatabaseSync,
  id: string,
  defaults: LeaguePlaybackPacing,
): LeaguePlaybackPacing {
  const settings = db
    .prepare(
      'SELECT league_pitch_ms AS leaguePitchMs, round_pause_ms AS roundPauseMs FROM league_playback_settings WHERE league_id=?',
    )
    .get(id) as LeaguePlaybackSettings | undefined;
  return {
    leaguePitchMs: settings?.leaguePitchMs ?? defaults.leaguePitchMs,
    roundPauseMs: settings?.roundPauseMs ?? defaults.roundPauseMs,
  };
}

export function readPlaybackSettings(db: DatabaseSync, defaults: PlaybackPacing): PlaybackSettings {
  return (
    (db
      .prepare(
        `SELECT max(1000, league_pitch_ms) AS leaguePitchMs, max(1000, round_pause_ms) AS roundPauseMs,
    max(1000, exhibition_pitch_ms) AS exhibitionPitchMs, warmup_ms AS warmupMs, wrapup_ms AS wrapupMs, revision FROM playback_settings WHERE id=1`,
      )
      .get() as PlaybackSettings | undefined) ?? { ...defaults, revision: 0 }
  );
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
  };
}

export function parseLeaguePlaybackSettings(input: unknown): LeaguePlaybackSettings {
  const body = object(input);
  return {
    revision: settingsRevision(body.revision),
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
    const { leaguePitchMs, roundPauseMs, revision } = settings;
    db.prepare(
      `INSERT INTO league_playback_settings(league_id,league_pitch_ms,round_pause_ms,revision) VALUES (?,?,?,?)
      ON CONFLICT(league_id) DO UPDATE SET league_pitch_ms=excluded.league_pitch_ms, round_pause_ms=excluded.round_pause_ms, revision=excluded.revision`,
    ).run(id, leaguePitchMs, roundPauseMs, revision + 1);
    return { ...league, ...settings, revision: revision + 1 };
  });
}

export function savePlaybackSettings(
  db: DatabaseSync,
  settings: PlaybackSettings,
): PlaybackSettings {
  const { leaguePitchMs, roundPauseMs, exhibitionPitchMs, warmupMs, wrapupMs, revision } = settings;
  const values = [leaguePitchMs, roundPauseMs, exhibitionPitchMs, warmupMs, wrapupMs] as const;
  const update =
    revision === 0
      ? db
          .prepare(
            'INSERT INTO playback_settings(id,league_pitch_ms,round_pause_ms,exhibition_pitch_ms,warmup_ms,wrapup_ms,revision) VALUES (1,?,?,?,?,?,1) ON CONFLICT(id) DO NOTHING',
          )
          .run(...values)
      : db
          .prepare(
            `UPDATE playback_settings SET league_pitch_ms=?, round_pause_ms=?, exhibition_pitch_ms=?, warmup_ms=?, wrapup_ms=?, revision=revision+1
      WHERE id=1 AND revision=?`,
          )
          .run(...values, revision);
  if (!update.changes) conflict();
  return { ...settings, revision: revision + 1 };
}
