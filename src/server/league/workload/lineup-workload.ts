import type { DatabaseSync } from 'node:sqlite';
import type { LineupPlayer } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';
import type {
  LineupBattingStats,
  LineupWorkload,
  RecentLineupWorkload,
} from '#simulation/models/lineup-policy';

const workloadGames = 16;
const catchingGames = 4;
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

export function recentLineupWorkload(
  database: DatabaseSync,
  clubId: string,
  seasonId: string,
  realTimeScheduledAt?: number,
): LineupWorkload {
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
  const catcherBoxes = cards.slice(0, catchingGames);
  const positionalOuts =
    catcherBoxes.length === catchingGames &&
    catcherBoxes.every(({ fielding }) => Array.isArray(fielding));
  for (const id of calls[0]?.keys() ?? []) {
    const positions = calls.map((card) => card.get(id));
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
  const seasonBatting = readLineupBatting(database, parameters);
  const prior = rows[0]?.scheduledAt;
  const scheduledBreak =
    realTimeScheduledAt !== undefined &&
    prior != null &&
    realTimeScheduledAt - prior >= scheduledBreakMs;
  return { recent, seasonBatting, ...(scheduledBreak && { scheduledBreak }) };
}

function consecutive<T>(values: readonly T[], matches: (value: T) => boolean) {
  const stopped = values.findIndex((value) => !matches(value));
  return stopped < 0 ? values.length : stopped;
}

function readLineupBatting(database: DatabaseSync, parameters: { $club: string; $season: string }) {
  const rows = database
    .prepare(
      `${clubFinals}, batting AS (
    SELECT batter.value AS line, g.box -> ('$.' || g.side || '.details.batting') -> (batter.value ->> '$.playerId') AS extras
    FROM games g CROSS JOIN json_each(g.box, '$.' || g.side || '.batting') batter WHERE g.phase = 'regular'
  ), stats AS (
    SELECT line ->> '$.playerId' AS playerId, sum(line ->> '$.hits') AS hits, sum(line ->> '$.walks') AS walks,
      sum(line ->> '$.atBats') AS atBats, sum(extras ->> '$.totalBases') AS totalBases,
      sum(extras ->> '$.hitByPitch') AS hitByPitch, sum(extras ->> '$.sacrificeFlies') AS sacrificeFlies,
      sum(extras ->> '$.plateAppearances') AS plateAppearances
    FROM batting WHERE extras ->> '$.plateAppearances' IS NOT NULL AND extras ->> '$.totalBases' IS NOT NULL
      AND extras ->> '$.hitByPitch' IS NOT NULL AND extras ->> '$.sacrificeFlies' IS NOT NULL GROUP BY playerId
  )
  SELECT playerId, plateAppearances, (1.0 * hits + walks + hitByPitch) / (atBats + walks + hitByPitch + sacrificeFlies) AS onBase,
    1.0 * totalBases / atBats AS slugging FROM stats WHERE atBats > 0`,
    )
    .all(parameters) as unknown as (LineupBattingStats & { playerId: string })[];
  return new Map(rows.map(({ playerId, ...stats }) => [playerId, stats]));
}
