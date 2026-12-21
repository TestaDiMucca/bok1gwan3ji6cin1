import type { DatabaseSync } from 'node:sqlite';
import type { ScrubOverview, ScrubPoolPlayer } from '#models/scrub';
import { readScrubPool } from '#server/baseball/simulation/scrub/freeze';
import { buildScrubFixture, validScrubAssignments } from '#server/baseball/simulation/scrub/roster';
import {
  readScrubSettings,
  readScrubGame,
} from '#server/baseball/simulation/scrub/runtime/repository';
import { lineupTime, pendingScrubSlot, readPreparedLineups, scrubSeed } from './lineups.ts';

export function scrubOverview(
  db: DatabaseSync,
  now: number,
  paused: boolean,
  failed = false,
): ScrubOverview {
  const settings = readScrubSettings(db),
    game = readScrubGame(db);
  const slot = pendingScrubSlot(settings, now);
  const pool = readScrubPool(db, undefined, settings.ecosystem ?? 'men');
  const plan = slot && readPreparedLineups(db, settings, slot.at);
  const fixture =
    slot && validScrubAssignments(pool, plan)
      ? buildScrubFixture(pool, scrubSeed(slot.at), plan)
      : undefined;
  return {
    now,
    missingPlayers: Math.max(0, 18 - pool.length),
    settings,
    paused,
    failed,
    nextAt: slot?.at,
    lineupsAt: slot && lineupTime(slot.at),
    lineups:
      fixture && slot
        ? { scheduledAt: slot.at, away: fixture.away, home: fixture.home }
        : undefined,
    pool:
      fixture || game?.snapshot.status === 'playing'
        ? []
        : pool.map(({ role, profile }): ScrubPoolPlayer => ({
            id: profile.id,
            name: profile.name,
            portrait: profile.portrait,
            height: profile.height,
            weight: profile.weight,
            position: role === 'pitcher' ? 'P' : 'position' in profile ? profile.position : 'DH',
          })),
    game: game && { id: game.id, date: game.date, cursor: game.cursor, snapshot: game.snapshot },
  };
}
