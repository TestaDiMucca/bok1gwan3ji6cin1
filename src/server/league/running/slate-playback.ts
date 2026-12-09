import type { DatabaseSync } from 'node:sqlite';
import type { LeaguePlaybackPacing } from '#models/admin';
import type { GamePhase, LeagueRules } from '#models/league/league';
import { leagueTuningProfiles, type LeagueTuningId } from '#data/simulation/league-tuning';
import { tuningForNewGame } from '#data/simulation/season-engine';
import { randomFor } from '#helpers/generation/selection';
import type { FrozenGame } from '#server/games/playback';
import { pitchDelay } from '#server/games/pacing';
import type { createWriteQueue, WriteStatement } from '#server/storage/write-queue';
import { isSimulationEngine } from '#simulation/game';
import type { SimulationTuning } from '#simulation/models/tuning';
import type { LineupPolicy } from '#simulation/models/lineup-policy';
import {
  checkpointWrites,
  matchesLiveCheckpoint,
  readStoredGame,
  resultWrite,
  startGameWrite,
} from '#server/league/history/game-checkpoints';
import { pruneHistoryWrites } from '#server/league/history/history-retention';
import { leagueGameInputs } from '#server/league/game/game-inputs';
import { createLeaguePlayback } from './league-playback.ts';
import { type StoredSeason, readSeason, readTeamRoster } from '#server/league/repository';
import { teamGameNumber } from '#server/league/scheduling/schedule-repository';
import { readInjuredList } from '#server/league/workload/injured-list';
import { recentPitching } from '#server/league/workload/recent-pitching';
import { pitcherBattingExperience } from '#server/league/game/pitcher-batting-experience';
import { recentLineupWorkload } from '#server/league/workload/lineup-workload';
import { readRotationWorkload } from '#server/league/workload/rotation-workload';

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
  playback: ReturnType<typeof createLeaguePlayback>;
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
  leaguePacing?: (id: string) => LeaguePlaybackPacing;
  tuningOverride?: LeagueTuningId;
  acceleratedBatchSize?: number;
  bootTime: number;
  fastForward?: { readonly throughTime?: number };
}

export async function playCalendarSlate(
  runtime: SlateRuntime,
  seasons: readonly StoredSeason[],
  slate: number,
): Promise<boolean> {
  const { database, now, wait, writer, signal, fastForward } = runtime;
  const bySeason = new Map(seasons.map((season) => [season.id, season]));
  const ids = [...bySeason.keys()];
  const fixtures = database
    .prepare(
      `
    SELECT g.id, g.season_id AS seasonId, g.away_season_id AS awaySeasonId, g.home_team_id AS homeId, g.away_team_id AS awayId,
           g.scheduled_at AS scheduledAt, g.phase, r.cursor, r.status
    FROM scheduled_games g LEFT JOIN league_game_runs r ON r.game_id = g.id
    WHERE g.slate = ? AND g.season_id IN (${ids.map(() => '?').join(', ')})
    ORDER BY g.season_id, g.slot
  `,
    )
    .all(slate, ...ids) as unknown as FixtureRow[];
  if (!fixtures.length) throw new Error(`No games were published for slate ${slate}.`);

  const incomplete = fixtures.filter(({ status }) => status !== 'final');
  const cutoff = fastForward?.throughTime;
  let pending =
    cutoff === undefined
      ? incomplete
      : incomplete.filter(({ scheduledAt }) => scheduledAt !== null && scheduledAt <= cutoff);
  const deferred = pending.length < incomplete.length;
  let active: CurrentGame[] = [];
  while (!signal.aborted && (pending.length || active.length)) {
    const time = now();
    const due = fastForward ? pending : pending.filter((game) => dueAt(game) <= time);
    pending = fastForward ? [] : pending.filter((game) => dueAt(game) > time);
    active.push(...(await openGames(runtime, bySeason, due, slate, time)));

    const writes = active.flatMap((game) =>
      advanceDueGame(game, now(), runtime.acceleratedBatchSize),
    );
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
  return game.status === 'live' ? 0 : (game.scheduledAt ?? 0);
}

async function openGames(
  runtime: SlateRuntime,
  seasons: ReadonlyMap<string, StoredSeason>,
  fixtures: readonly FixtureRow[],
  slate: number,
  now: number,
): Promise<CurrentGame[]> {
  if (!fixtures.length) return [];
  const { database, writer, bootTime, pitchMs } = runtime;
  const pitchBySeason = new Map(
    [...seasons].map(([id, { leagueId }]) => [
      id,
      runtime.leaguePacing?.(leagueId).leaguePitchMs ?? pitchMs,
    ]),
  );
  const prepared = fixtures.map((fixture) => {
    const stored = readStoredGame(database, fixture.id);
    const frozen = stored
      ? (JSON.parse(stored.inputs) as FrozenGame)
      : freezeGame(database, seasons, fixture, slate, runtime.tuningOverride);
    if (!isSimulationEngine(frozen.engine))
      throw new Error(`Unsupported engine version for ${fixture.id}.`);
    const playback = createLeaguePlayback(frozen);
    for (let cursor = 0; cursor < (stored?.cursor ?? 0); cursor++) playback.advance();
    if (stored && !matchesLiveCheckpoint(playback.snapshot(), stored.snapshot)) {
      throw new Error(`Checkpoint mismatch for ${fixture.id}.`);
    }
    const accelerated = fixture.scheduledAt !== null && fixture.scheduledAt < bootTime;
    return {
      frozen,
      stored,
      game: {
        id: fixture.id,
        playback,
        cursor: stored?.cursor ?? 0,
        nextPitch: now,
        pitchMs:
          accelerated || runtime.fastForward ? 0 : (pitchBySeason.get(fixture.seasonId) ?? pitchMs),
      },
    };
  });
  const newGames = prepared
    .filter(({ stored }) => !stored)
    .flatMap(({ game, frozen }) => {
      const snapshot = game.playback.snapshot();
      const insert = startGameWrite(game.id, frozen, snapshot);
      return snapshot.status === 'final'
        ? [insert, resultWrite(game.id, snapshot.result, now)]
        : [insert];
    });
  const starts: WriteStatement[] =
    slate === 1 && newGames.length > 0
      ? [...seasons.values()]
          .filter(({ mode, startedAt }) => mode === 'constant' && startedAt == null)
          .map(({ id }) => ({
            sql: 'UPDATE seasons SET started_at=? WHERE id=? AND started_at IS NULL',
            values: [now, id],
          }))
      : [];
  const live = prepared.filter(({ game }) => game.playback.snapshot().status === 'playing');
  await writer.write([
    ...newGames,
    ...starts,
    ...(live.length < prepared.length ? pruneHistoryWrites() : []),
  ]);
  return live.map(({ game }) => game);
}

function freezeGame(
  database: DatabaseSync,
  seasons: ReadonlyMap<string, StoredSeason>,
  fixture: FixtureRow,
  slate: number,
  tuningOverride?: LeagueTuningId,
): FrozenGame {
  const season = seasons.get(fixture.seasonId);
  const away = readTeamRoster(database, fixture.awayId);
  const home = readTeamRoster(database, fixture.homeId);
  if (!season || !away || !home) throw new Error(`Missing season or roster for ${fixture.id}.`);
  const tuningProfile = tuningOverride ?? tuningForNewGame(season.engine, season.tuningProfile);
  const tuning: SimulationTuning = leagueTuningProfiles[tuningProfile];
  const lineupPolicy = season.engine >= 7 ? tuning.lineup : undefined;
  const scheduledAt = season.mode === 'real-time' ? (fixture.scheduledAt ?? undefined) : undefined;
  const inputs = (roster: typeof away, seasonId: string) =>
    freezeClub(database, roster, seasonId, slate, season.engine, lineupPolicy, scheduledAt);
  return {
    ...leagueGameInputs({
      away: inputs(away, fixture.awaySeasonId ?? season.id),
      home: inputs(home, season.id),
      seed: Math.floor(randomFor(season.seed, fixture.id)() * 2 ** 32),
      phase: fixture.phase,
      rules: JSON.parse(season.rules) as LeagueRules,
      tuningProfile,
      engine: season.engine,
      lineupPolicy,
    }),
    tuningProfile,
    engine: season.engine,
    scorerVersion: season.scorerVersion,
  };
}

function freezeClub(
  database: DatabaseSync,
  roster: NonNullable<ReturnType<typeof readTeamRoster>>,
  seasonId: string,
  slate: number,
  engine: number,
  lineupPolicy: LineupPolicy | undefined,
  scheduledAt: number | undefined,
) {
  const clubId = roster.team.id;
  const active = engine >= 5;
  return {
    roster: active ? { ...roster, injuredList: readInjuredList(database, clubId) } : roster,
    gameNumber: teamGameNumber(database, seasonId, slate, clubId),
    ...(active && { recentPitches: recentPitching(database, clubId) }),
    ...(engine >= 7 && {
      pitcherBatting: pitcherBattingExperience(database, clubId),
      nonDhHome:
        (
          JSON.parse(
            readSeason(database, roster.team.leagueId)?.rules ?? '{}',
          ) as Partial<LeagueRules>
        ).designatedHitter === false,
    }),
    ...(lineupPolicy && {
      lineupWorkload: recentLineupWorkload(database, clubId, seasonId, scheduledAt),
    }),
    ...(lineupPolicy?.rotation && {
      rotationWorkload: readRotationWorkload(
        database,
        clubId,
        seasonId,
        lineupPolicy.rotation,
        scheduledAt,
      ),
    }),
  };
}

function advanceDueGame(
  game: CurrentGame,
  now: number,
  acceleratedBatchSize = 24,
): WriteStatement[] {
  if (game.nextPitch > now) return [];
  const before = game.cursor;
  const events = [];
  const count = game.pitchMs === 0 ? acceleratedBatchSize : 1;
  for (let index = 0; index < count && game.playback.snapshot().status === 'playing'; index++) {
    const event = game.playback.advance();
    if (event) events.push(event);
  }
  const snapshot = game.playback.snapshot();
  game.cursor += events.length;
  game.nextPitch = now + pitchDelay(game.pitchMs, snapshot);
  return checkpointWrites(
    game.id,
    before,
    events,
    snapshot,
    now,
    game.playback.pitchingDecisions(),
  );
}
