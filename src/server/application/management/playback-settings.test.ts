import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { applyMigrations } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import {
  effectiveLeaguePlayback,
  parseLeaguePlaybackSettings,
  saveLeaguePlaybackSettings,
  parsePlaybackSettings,
  readPlaybackSettings,
  savePlaybackSettings,
} from './playback-settings.ts';
import { readRestingUntil } from '#server/baseball/league/rest-hours';

it('upgrades old warmup limits, preserves settings and accepts the admin five-to-sixty-second range', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(
    db,
    migrations.slice(
      0,
      migrations.findIndex(
        (step) => typeof step === 'function' && step.name === 'fieldPresentationSchema',
      ),
    ),
  );
  db.prepare(
    'INSERT INTO playback_settings(id,league_pitch_ms,round_pause_ms,exhibition_pitch_ms,revision,warmup_ms,wrapup_ms) VALUES(1,1500,30000,1500,1,2000,2000)',
  ).run();
  applyMigrations(db);
  const defaults = {
    leaguePitchMs: 1500,
    roundPauseMs: 30000,
    exhibitionPitchMs: 1500,
    warmupMs: 10000,
    wrapupMs: 2000,
  };
  const upgraded = readPlaybackSettings(db, defaults);
  expect(upgraded.warmupMs).toBe(10000);
  expect(upgraded).toMatchObject({ restStart: null, restEnd: null });
  const long = savePlaybackSettings(db, parsePlaybackSettings({ ...upgraded, warmupMs: 60000 }));
  expect(readPlaybackSettings(db, defaults).warmupMs).toBe(60000);
  expect(() => parsePlaybackSettings({ ...long, warmupMs: 4999 })).toThrow('between 5 and 60');
  expect(() => parsePlaybackSettings({ ...long, warmupMs: 60001 })).toThrow('between 5 and 60');
  expect(
    savePlaybackSettings(db, parsePlaybackSettings({ ...long, warmupMs: 5000 })).warmupMs,
  ).toBe(5000);
  expect(readPlaybackSettings(db, defaults).leaguePitchMs).toBe(1500);
  const withRest = savePlaybackSettings(
    db,
    parsePlaybackSettings({
      ...readPlaybackSettings(db, defaults),
      restStart: '22:30',
      restEnd: '05:45',
    }),
  );
  expect(readPlaybackSettings(db, defaults)).toMatchObject({
    restStart: '22:30',
    restEnd: '05:45',
    revision: withRest.revision,
  });
});

it('stores an optional pair of rest hours and rejects incomplete or full-day windows', () => {
  const settings = {
    revision: 0,
    leaguePitchMs: 1500,
    roundPauseMs: 30000,
    exhibitionPitchMs: 1500,
    warmupMs: 10000,
    wrapupMs: 2000,
    restStart: '22:30',
    restEnd: '05:45',
  };
  expect(parsePlaybackSettings(settings)).toMatchObject({ restStart: '22:30', restEnd: '05:45' });
  expect(() => parsePlaybackSettings({ ...settings, restEnd: null })).toThrow(
    'Enter both rest times',
  );
  expect(() => parsePlaybackSettings({ ...settings, restEnd: '22:30' })).toThrow(
    'must be different',
  );
});

it('inherits, overrides and disables the rest window for a constant league', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db);
  db.exec(`INSERT INTO leagues(id,name) VALUES ('test','Test');
    INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile,scheduling_mode) VALUES ('season','test',1,1,'short','{}','standard','constant');`);
  const defaults = {
    leaguePitchMs: 1000,
    roundPauseMs: 1000,
    restStart: '22:00',
    restEnd: '06:00',
  };
  savePlaybackSettings(
    db,
    parsePlaybackSettings({
      ...defaults,
      exhibitionPitchMs: 1000,
      warmupMs: 5000,
      wrapupMs: 2000,
      revision: 0,
    }),
  );
  const now = Date.UTC(2026, 11, 14, 2);
  expect(readRestingUntil(db, 'season', now)).toBe(Date.UTC(2026, 11, 14, 6));
  const override = parseLeaguePlaybackSettings({
    revision: 0,
    leaguePitchMs: null,
    roundPauseMs: null,
    restOverride: true,
    restStart: '01:00',
    restEnd: '03:00',
  });
  saveLeaguePlaybackSettings(db, 'test', override);
  expect(effectiveLeaguePlayback(db, 'test', defaults).restEnd).toBe('03:00');
  expect(readRestingUntil(db, 'season', now)).toBe(Date.UTC(2026, 11, 14, 3));
  saveLeaguePlaybackSettings(db, 'test', {
    ...override,
    revision: 1,
    restStart: null,
    restEnd: null,
  });
  expect(readRestingUntil(db, 'season', now)).toBeUndefined();
  expect(() => parseLeaguePlaybackSettings({ ...override, restEnd: null })).toThrow(
    'Enter both rest times',
  );
});
