import {
  historicalStrategicBatting,
  strategicBatting,
  recentStrategyBatting,
} from '#server/baseball/league/managers/strategy/workload';
import type { DatabaseSync } from 'node:sqlite';
import { clubPlayerHistories } from '#server/baseball/league/workload/history/player-history';
import type { LineupPlayer } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';
import type {
  LineupBattingStats,
  LineupWorkload,
  RecentLineupWorkload,
} from '#simulation/models/lineup-policy';

const workloadGames = 16;
export const catchingGames = 4;
const scheduledBreakMs = 36 * 60 * 60 * 1000;

const clubFinals = `WITH games AS (
  SELECT g.slate, g.slot, g.id, g.phase, g.scheduled_at AS scheduledAt, run.inputs, r.box_score AS box,
    CASE WHEN g.home_team_id = $club THEN 'home' ELSE 'away' END AS side
  FROM scheduled_games g JOIN league_game_results r ON r.game_id = g.id
  JOIN league_game_runs run ON run.game_id = g.id
  WHERE r.counts_stats = 1 AND ((g.home_team_id = $club AND g.season_id = $season)
    OR (g.away_team_id = $club AND coalesce(g.away_season_id, g.season_id) = $season))
)`;

interface RecentCardRow {
  lineup: string | null;
  fielding: string | null;
  scheduledAt: number | null;
}

export interface CatcherGames {
  readonly complete: boolean;
  /** Catcher outs for the latest games, newest first. */
  readonly byPlayer: ReadonlyMap<string, readonly number[]>;
}

export function recentLineupWorkload(
  database: DatabaseSync,
  clubId: string,
  seasonId: string,
  realTimeScheduledAt?: number,
  strategy = false,
): LineupWorkload {
  return recentLineupWorkloadWithCatching(database, clubId, seasonId, realTimeScheduledAt, strategy)
    .workload;
}

export function recentLineupWorkloadWithCatching(
  database: DatabaseSync,
  clubId: string,
  seasonId: string,
  realTimeScheduledAt?: number,
  strategy = false,
): { workload: LineupWorkload; catcherGames: CatcherGames } {
  const parameters = { $club: clubId, $season: seasonId };
  const rows = database
    .prepare(
      `${clubFinals}
    SELECT scheduledAt, inputs -> ('$.fixture.' || side || '.lineup') AS lineup,
      box -> ('$.' || side || '.fielding') AS fielding
    FROM games ORDER BY slate DESC, slot DESC, id DESC LIMIT ${workloadGames}`,
    )
    .all(parameters) as unknown as RecentCardRow[];
  const cards = rows.flatMap(({ lineup, fielding }) =>
    lineup === null
      ? []
      : [
          {
            lineup: JSON.parse(lineup) as readonly LineupPlayer[],
            fielding: fielding ? (JSON.parse(fielding) as TeamBoxScore['fielding']) : undefined,
          },
        ],
  );
  const calls = cards.map(
    ({ lineup }) => new Map(lineup.map(({ id, position }) => [id, position])),
  );
  const recent = new Map<string, RecentLineupWorkload>();
  const catcherByPlayer = new Map<string, number[]>();
  const catcherBoxes = cards.slice(0, catchingGames);
  const positionalOuts =
    catcherBoxes.length === catchingGames &&
    catcherBoxes.every(({ fielding }) => Array.isArray(fielding));
  for (const id of calls[0]?.keys() ?? []) {
    const positions = calls.map((card) => card.get(id));
    if (positionalOuts)
      catcherByPlayer.set(
        id,
        catcherBoxes.map(({ fielding }) =>
          (fielding ?? [])
            .filter((line) => line.playerId === id && line.position === 'C')
            .reduce((total, line) => total + line.outs, 0),
        ),
      );
    const catcherOuts = positionalOuts
      ? catcherBoxes
          .flatMap(({ fielding }) => fielding ?? [])
          .filter((line) => line.playerId === id && line.position === 'C')
          .reduce((total, line) => total + line.outs, 0)
      : undefined;
    recent.set(id, {
      consecutiveStarts: consecutive(positions, (position) => position !== undefined),
      consecutiveFieldStarts: consecutive(positions, (position) =>
        Boolean(position && position !== 'DH' && position !== 'P'),
      ),
      consecutiveCatcherStarts: consecutive(positions, (position) => position === 'C'),
      ...(catcherOuts !== undefined && { catcherOuts }),
    });
  }
  if (positionalOuts)
    for (const id of new Set(
      catcherBoxes.flatMap(({ fielding }) =>
        (fielding ?? []).filter((line) => line.position === 'C').map((line) => line.playerId),
      ),
    ))
      if (!catcherByPlayer.has(id))
        catcherByPlayer.set(
          id,
          catcherBoxes.map(({ fielding }) =>
            (fielding ?? [])
              .filter((line) => line.playerId === id && line.position === 'C')
              .reduce((total, line) => total + line.outs, 0),
          ),
        );
  const batting = battingWorkload(database, clubId, seasonId, strategy);
  const carried = clubPlayerHistories(database, clubId, seasonId);
  for (const [id, history] of carried) {
    const positions = history.map((game) => game.position);
    const catching = history.slice(0, catchingGames);
    const catcherOuts =
      catching.length === catchingGames && catching.every((game) => game.catcherOuts !== undefined)
        ? catching.reduce((sum, game) => sum + game.catcherOuts!, 0)
        : undefined;
    if (catcherOuts !== undefined)
      catcherByPlayer.set(
        id,
        catching.map((game) => game.catcherOuts!),
      );
    else catcherByPlayer.delete(id);
    recent.set(id, {
      consecutiveStarts: consecutive(positions, (position) => position !== undefined),
      consecutiveFieldStarts: consecutive(positions, (position) =>
        Boolean(position && position !== 'DH' && position !== 'P'),
      ),
      consecutiveCatcherStarts: consecutive(positions, (position) => position === 'C'),
      ...(catcherOuts !== undefined && { catcherOuts }),
    });
  }
  const prior = rows[0]?.scheduledAt;
  const scheduledBreak = hasScheduledBreak(realTimeScheduledAt, prior, carried);
  return {
    workload: { recent, ...batting, ...(scheduledBreak && { scheduledBreak }) },
    catcherGames: { complete: positionalOuts, byPlayer: catcherByPlayer },
  };
}

function hasScheduledBreak(
  at: number | undefined,
  prior: number | null | undefined,
  carried: ReturnType<typeof clubPlayerHistories>,
) {
  return (
    at !== undefined &&
    prior != null &&
    at - prior >= scheduledBreakMs &&
    [...carried.values()].every(
      (history) =>
        history.length === 0 || (history[0].at != null && at - history[0].at >= scheduledBreakMs),
    )
  );
}

function consecutive<T>(values: readonly T[], matches: (value: T) => boolean) {
  const stopped = values.findIndex((value) => !matches(value));
  return stopped < 0 ? values.length : stopped;
}

function readLineupBatting(database: DatabaseSync, parameters: { $club: string; $season: string }) {
  const rows = database
    .prepare(
      `WITH sides(side) AS (VALUES('away'),('home')), games AS (
    SELECT r.box_score AS box,s.side,g.phase,CASE s.side WHEN 'home' THEN g.home_team_id ELSE g.away_team_id END AS clubId FROM scheduled_games g
    JOIN league_game_results r ON r.game_id=g.id CROSS JOIN sides s
    WHERE r.counts_stats=1 AND g.phase='regular' AND
      CASE s.side WHEN 'home' THEN g.season_id ELSE coalesce(g.away_season_id,g.season_id) END=$season
  ), batting AS (
    SELECT g.clubId,batter.value AS line, g.box -> ('$.' || g.side || '.details.batting') -> (batter.value ->> '$.playerId') AS extras
    FROM games g CROSS JOIN json_each(g.box, '$.' || g.side || '.batting') batter WHERE g.phase = 'regular'
  ), stats AS (
    SELECT line ->> '$.playerId' AS playerId,max(clubId=$club) AS own, sum(line ->> '$.hits') AS hits, sum(line ->> '$.walks') AS walks,
      sum(line ->> '$.atBats') AS atBats, sum(extras ->> '$.totalBases') AS totalBases,
      sum(extras ->> '$.hitByPitch') AS hitByPitch, sum(extras ->> '$.sacrificeFlies') AS sacrificeFlies,
      sum(extras ->> '$.plateAppearances') AS plateAppearances
    FROM batting WHERE extras ->> '$.plateAppearances' IS NOT NULL AND extras ->> '$.totalBases' IS NOT NULL
      AND extras ->> '$.hitByPitch' IS NOT NULL AND extras ->> '$.sacrificeFlies' IS NOT NULL GROUP BY playerId
  )
  SELECT playerId, plateAppearances, (1.0 * hits + walks + hitByPitch) / (atBats + walks + hitByPitch + sacrificeFlies) AS onBase,
    1.0 * totalBases / atBats AS slugging FROM stats WHERE atBats > 0
      AND (own=1 OR playerId IN(SELECT id FROM club_roster WHERE team_id=$club))`,
    )
    .all(parameters) as unknown as (LineupBattingStats & { playerId: string })[];
  return new Map(rows.map(({ playerId, ...stats }) => [playerId, stats]));
}

function battingWorkload(
  database: DatabaseSync,
  clubId: string,
  seasonId: string,
  strategy: boolean,
) {
  if (strategy)
    return {
      seasonBatting: strategicBatting(database, clubId, seasonId),
      historicalBatting: historicalStrategicBatting(database, clubId, seasonId),
      recentBatting: recentStrategyBatting(database, clubId, seasonId),
    };
  return { seasonBatting: readLineupBatting(database, { $club: clubId, $season: seasonId }) };
}
