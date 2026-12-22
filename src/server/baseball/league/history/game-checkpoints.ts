import { spectatorSnapshot } from '#server/baseball/simulation/games/spectator-fixture';
import {
  isMandatoryManagerChange,
  managerMoveCredits,
} from '#server/baseball/league/managers/move-credits';
import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionSnapshot, ExhibitionUpdate } from '#models/exhibition';
import type {
  GameEvent,
  GameResult,
  NotableGameTracking,
  PitchingDecisions,
} from '#models/game-result';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { WriteOperation, WriteStatement } from '#server/infrastructure/storage/write-queue';
import { simulatedInjuryWrite } from '#server/baseball/league/workload/injured-list';
import { notableGameWrites } from './notable-writes.ts';

type Checkpoint = Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;

export interface StoredGame {
  readonly stage?: string;
  readonly stageUntil?: number;
  readonly status: 'live' | 'final';
  readonly inputs: string;
  readonly snapshot: string;
  readonly cursor: number;
}

export function readStoredGame(database: DatabaseSync, gameId: string): StoredGame | undefined {
  return database
    .prepare(
      'SELECT stage,stage_until AS stageUntil,status, inputs, snapshot, cursor FROM league_game_runs WHERE game_id = ?',
    )
    .get(gameId) as StoredGame | undefined;
}

export function matchesLiveCheckpoint(snapshot: Checkpoint, saved: string): boolean {
  if (JSON.stringify(snapshot) === saved) return true;
  const previous = JSON.parse(saved) as Checkpoint;
  if (snapshot.status !== 'playing' || previous.status !== 'playing') return false;
  if (previous.boxScore.away.details || previous.boxScore.home.details) return false;

  // Earlier saves recorded the same pitch sequence without supplemental box-score counters.
  const away = { ...snapshot.boxScore.away, details: undefined };
  const home = { ...snapshot.boxScore.home, details: undefined };
  return JSON.stringify({ ...snapshot, boxScore: { away, home } }) === saved;
}

export function readGameUpdate(
  database: DatabaseSync,
  gameId: string,
  after?: number,
  now = Date.now(),
): ExhibitionUpdate | undefined {
  const stored = database
    .prepare(
      `
    SELECT run.stage,run.stage_until,run.next_play_at,run.snapshot, run.cursor, r.home_runs_by_batter, coalesce(r.detail_retained, 1) AS detail,
           (SELECT json_group_array(json(event)) FROM (
             SELECT event FROM league_game_events WHERE game_id = run.game_id AND sequence > max(?, run.cursor - 40)
             AND sequence <= run.cursor ORDER BY sequence
           )) AS events
    FROM league_game_runs run LEFT JOIN league_game_results r ON r.game_id = run.game_id WHERE run.game_id = ?
  `,
    )
    .get(after ?? Number.MAX_SAFE_INTEGER, gameId);
  if (!stored) return undefined;
  const snapshot = {
    ...JSON.parse(String(stored.snapshot)),
    lifecycle: stored.stage === 'warming' || stored.stage === 'wrapping' ? stored.stage : undefined,
  } as Checkpoint;
  return {
    snapshot: spectatorSnapshot(
      snapshot.status === 'final' &&
        !snapshot.result.away.details &&
        typeof stored.home_runs_by_batter === 'string'
        ? {
            ...snapshot,
            result: addLegacyPitchingHomers(snapshot.result, stored.home_runs_by_batter),
          }
        : snapshot,
    ),
    fieldResumeInMs:
      stored.stage === 'wrapping'
        ? undefined
        : Math.max(0, Number(stored.stage_until ?? stored.next_play_at ?? now) - now),
    cursor: Number(stored.cursor),
    events: JSON.parse(String(stored.events)) as GameEvent[],
    historyAvailable: Boolean(stored.detail),
  };
}

function addLegacyPitchingHomers(result: GameResult, saved: string): GameResult {
  const homers = JSON.parse(saved) as Record<string, number>;
  const count = (side: 'away' | 'home') =>
    result[side].batting.reduce((sum, { playerId }) => sum + (homers[playerId] ?? 0), 0);
  return {
    ...result,
    away: {
      ...result.away,
      details: { batting: {}, pitching: { homeRunsAllowed: count('home') } },
    },
    home: {
      ...result.home,
      details: { batting: {}, pitching: { homeRunsAllowed: count('away') } },
    },
  };
}

function snapshotValues(snapshot: Checkpoint) {
  const scores = snapshot.status === 'final' ? snapshot.result : snapshot.lineScore;
  return [
    JSON.stringify(snapshot),
    snapshot.status === 'final' ? 'final' : 'live',
    snapshot.position.inning,
    snapshot.position.batting,
    scores.away.runs,
    scores.home.runs,
    scores.away.hits,
    scores.home.hits,
    scores.away.errors,
    scores.home.errors,
    JSON.stringify(scores.away.innings),
    JSON.stringify(scores.home.innings),
  ] as const;
}

export function startGameWrite(
  id: string,
  frozen: FrozenGame,
  snapshot: Checkpoint,
): WriteStatement {
  return {
    sql: `INSERT INTO league_game_runs (game_id, inputs, cursor, snapshot, status, inning, batting, away_runs, home_runs,
                                        away_hits, home_hits, away_errors, home_errors, away_innings, home_innings)
          VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(game_id) DO NOTHING`,
    values: [id, JSON.stringify(frozen), ...snapshotValues(snapshot)],
  };
}

export function checkpointWrites(
  id: string,
  before: number,
  events: readonly GameEvent[],
  snapshot: Checkpoint,
  now: number,
  decisions?: PitchingDecisions,
  notables?: NotableGameTracking,
  deferFinal = false,
  situational?: import('#server/baseball/statistics/summaries/situational').SituationalStats,
  visual?: import('#models/visual-stats').VisualEvidence,
): WriteOperation[] {
  const writes: WriteOperation[] = [
    {
      sql: `UPDATE league_game_runs SET snapshot = ?, status = ?, inning = ?, batting = ?, away_runs = ?, home_runs = ?,
          away_hits = ?, home_hits = ?, away_errors = ?, home_errors = ?, away_innings = ?, home_innings = ?, cursor = ?
          WHERE game_id = ? AND cursor = ? AND status = 'live'`,
      values: [...snapshotValues(snapshot), before + events.length, id, before],
      expectChanges: 1,
    },
  ];
  for (const event of events)
    writes.push({
      sql: 'INSERT INTO league_game_events (game_id, sequence, event) VALUES (?, ?, ?)',
      values: [id, event.sequence, JSON.stringify(event)],
    });
  if (before === 0 && events.length > 0) writes.push({ openingNews: { gameId: id, now } });
  if (snapshot.status === 'final' && !deferFinal) {
    writes.push(resultWrite(id, snapshot.result, now, decisions, snapshot), scoutingWrite(id), {
      readinessGameId: id,
    });
    writes.push({ statsGameId: id, situational, notables, visual });
    if (notables) writes.push(...notableGameWrites(id, notables));
  }
  for (const { injuries = [] } of events) {
    for (const injury of injuries) writes.push(simulatedInjuryWrite(id, injury));
  }
  if (deferFinal)
    writes.push({ sql: "UPDATE league_game_runs SET status='live' WHERE game_id=?", values: [id] });
  return writes;
}

export function scoutingWrite(id: string): WriteOperation {
  return { scoutingGameId: id };
}

export function resultWrite(
  id: string,
  result: GameResult,
  now: number,
  decisions?: PitchingDecisions,
  cards?: Pick<Checkpoint, 'away' | 'home'>,
): WriteStatement {
  const { plays, away, home, forfeit } = result;
  const acting = (['away', 'home'] as const).flatMap((side) => {
    const openingCoach = cards?.[side].actingCoachId;
    if (openingCoach)
      return [
        { side, coachId: openingCoach, moves: managerMoveCredits(result, side, cards?.[side]) },
      ];
    const handoff = result.managerEjections?.find((e) => e.side === side && e.actingCoachId);
    if (!handoff) return [];
    const substitutions = (result.substitutions ?? []).filter((e) => e.sequence > handoff.sequence);
    return [
      {
        side,
        coachId: handoff.actingCoachId!,
        moves: managerMoveCredits({ ...result, substitutions }, side),
      },
    ];
  });
  const beforeHandoff = {
    ...result,
    substitutions: result.substitutions?.map((event) => ({
      ...event,
      changes: event.changes.filter((change) => {
        const ejection = result.managerEjections?.find(
          (entry) => entry.side === change.team && event.sequence > entry.sequence,
        );
        return !ejection || (!ejection.actingCoachId && isMandatoryManagerChange(change.reason));
      }),
    })),
  };
  const moves = {
    away: managerMoveCredits(beforeHandoff, 'away', cards?.away),
    home: managerMoveCredits(beforeHandoff, 'home', cards?.home),
    ...(acting.length && { acting }),
  };
  const homeRuns: Record<string, number> = {};
  for (const play of plays)
    if (play.outcome === 'homeRun') homeRuns[play.batterId] = (homeRuns[play.batterId] ?? 0) + 1;
  return {
    sql: `INSERT INTO league_game_results (game_id, completed_at, box_score, home_runs_by_batter, forfeiting_side, counts_stats, pitching_decisions, manager_moves)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    values: [
      id,
      now,
      JSON.stringify({ away, home }),
      JSON.stringify(homeRuns),
      forfeit?.losingSide ?? null,
      Number(forfeit?.countsStats ?? true),
      decisions ? JSON.stringify(decisions) : null,
      JSON.stringify(moves),
    ],
  };
}
