import type { DatabaseSync } from 'node:sqlite';
import type { GamePhase, LeagueRules } from '#models/league';
import { leagueTuningProfiles, type LeagueTuningId } from '#data/simulation/league-tuning';
import { randomFor } from '#helpers/generation/selection';
import { createPlayback, type FrozenGame } from '#server/games/playback';
import { pitchDelay } from '#server/games/pacing';
import type { createWriteQueue, WriteStatement } from '#server/storage/write-queue';
import { isSimulationEngine } from '#simulation/game';
import { checkpointWrites, matchesLiveCheckpoint, readStoredGame, startGameWrite } from './game-checkpoints.ts';
import { pruneHistoryWrites } from './history-retention.ts';
import { leagueGameInputs } from './game-inputs.ts';
import { type StoredSeason, readTeamRoster } from './repository.ts';
import { teamGameNumber } from './schedule-repository.ts';

interface FixtureRow {
  id: string;
  seasonId: string;
  awaySeasonId: string | null;
  homeId: string;
  awayId: string;
  scheduledAt: number | null;
  phase: GamePhase;
  cursor: number | null;
  status: 'live' | 'final' | null;
}

interface CurrentGame {
  id: string;
  playback: ReturnType<typeof createPlayback>;
  cursor: number;
  nextPitch: number;
  pitchMs: number;
}

export interface SlateRuntime {
  database: DatabaseSync;
  writer: ReturnType<typeof createWriteQueue>;
  now: () => number;
  wait: (ms: number) => Promise<void>;
  signal: AbortSignal;
  pitchMs: number;
  bootTime: number;
  fastForward?: { readonly throughTime?: number };
}

export async function playCalendarSlate(runtime: SlateRuntime, seasons: readonly StoredSeason[], slate: number): Promise<boolean> {
  const { database, now, wait, writer, signal, fastForward } = runtime;
  const bySeason = new Map(seasons.map((season) => [season.id, season]));
  const ids = [...bySeason.keys()];
  const fixtures = database.prepare(`
    SELECT g.id, g.season_id AS seasonId, g.away_season_id AS awaySeasonId, g.home_team_id AS homeId, g.away_team_id AS awayId,
           g.scheduled_at AS scheduledAt, g.phase, r.cursor, r.status
    FROM scheduled_games g LEFT JOIN league_game_runs r ON r.game_id = g.id
    WHERE g.slate = ? AND g.season_id IN (${ids.map(() => '?').join(', ')})
    ORDER BY g.season_id, g.slot
  `).all(slate, ...ids) as unknown as FixtureRow[];
  if (!fixtures.length) throw new Error(`No games were published for slate ${slate}.`);

  const incomplete = fixtures.filter(({ status }) => status !== 'final');
  const cutoff = fastForward?.throughTime;
  let pending = cutoff === undefined ? incomplete : incomplete.filter(({ scheduledAt }) => scheduledAt !== null && scheduledAt <= cutoff);
  const deferred = pending.length < incomplete.length;
  let active: CurrentGame[] = [];
  while (!signal.aborted && (pending.length || active.length)) {
    const time = now();
    const due = fastForward ? pending : pending.filter((game) => dueAt(game) <= time);
    pending = fastForward ? [] : pending.filter((game) => dueAt(game) > time);
    active.push(...await openGames(runtime, bySeason, due, slate, time));

    const writes = active.flatMap((game) => advanceDueGame(game, now()));
    const remaining = active.filter((game) => game.playback.snapshot().status !== 'final');
    if (remaining.length !== active.length) writes.push(...pruneHistoryWrites());
    await writer.write(writes);
    active = remaining;

    if (pending.length || active.length) {
      const next = Math.min(...pending.map(dueAt), ...active.map(({ nextPitch }) => nextPitch));
      await wait(Math.min(500, Math.max(0, next - now())));
    }
  }
  return !signal.aborted && !deferred;
}

function dueAt(game: FixtureRow): number {
  return game.status === 'live' ? 0 : game.scheduledAt ?? 0;
}

async function openGames(runtime: SlateRuntime, seasons: ReadonlyMap<string, StoredSeason>, fixtures: readonly FixtureRow[],
  slate: number, now: number): Promise<CurrentGame[]> {
  if (!fixtures.length) return [];
  const { database, writer, bootTime, pitchMs } = runtime;
  const prepared = fixtures.map((fixture) => {
    const stored = readStoredGame(database, fixture.id);
    const frozen = stored ? JSON.parse(stored.inputs) as FrozenGame : freezeGame(database, seasons, fixture, slate);
    if (!isSimulationEngine(frozen.engine)) throw new Error(`Unsupported engine version for ${fixture.id}.`);
    const playback = createPlayback(frozen);
    for (let cursor = 0; cursor < (stored?.cursor ?? 0); cursor++) playback.advance();
    if (stored && !matchesLiveCheckpoint(playback.snapshot(), stored.snapshot)) {
      throw new Error(`Checkpoint mismatch for ${fixture.id}.`);
    }
    const accelerated = fixture.scheduledAt !== null && fixture.scheduledAt < bootTime;
    return { frozen, stored, game: {
      id: fixture.id, playback, cursor: stored?.cursor ?? 0, nextPitch: now, pitchMs: accelerated ? 0 : pitchMs,
    } };
  });
  await writer.write(prepared.filter(({ stored }) => !stored)
    .map(({ game, frozen }) => startGameWrite(game.id, frozen, game.playback.snapshot())));
  return prepared.map(({ game }) => game);
}

function freezeGame(database: DatabaseSync, seasons: ReadonlyMap<string, StoredSeason>, fixture: FixtureRow, slate: number): FrozenGame {
  const season = seasons.get(fixture.seasonId);
  const away = readTeamRoster(database, fixture.awayId);
  const home = readTeamRoster(database, fixture.homeId);
  if (!season || !away || !home) throw new Error(`Missing season or roster for ${fixture.id}.`);
  if (!Object.hasOwn(leagueTuningProfiles, season.tuningProfile)) throw new Error('Unknown league tuning profile.');
  return {
    ...leagueGameInputs({
      away: { roster: away, gameNumber: teamGameNumber(database, fixture.awaySeasonId ?? season.id, slate, fixture.awayId) },
      home: { roster: home, gameNumber: teamGameNumber(database, season.id, slate, fixture.homeId) },
      seed: Math.floor(randomFor(season.seed, fixture.id)() * 2 ** 32), phase: fixture.phase,
      rules: JSON.parse(season.rules) as LeagueRules, tuningProfile: season.tuningProfile as LeagueTuningId,
    }),
    engine: season.engine,
    scorerVersion: season.scorerVersion,
  };
}

function advanceDueGame(game: CurrentGame, now: number): WriteStatement[] {
  if (game.nextPitch > now) return [];
  const before = game.cursor;
  const events = [];
  const count = game.pitchMs === 0 ? 24 : 1;
  for (let index = 0; index < count && game.playback.snapshot().status === 'playing'; index++) {
    events.push(game.playback.advance());
  }
  const snapshot = game.playback.snapshot();
  game.cursor += events.length;
  game.nextPitch = now + pitchDelay(game.pitchMs, snapshot);
  return checkpointWrites(game.id, before, events, snapshot, now);
}
