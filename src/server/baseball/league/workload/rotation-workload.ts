import type { DatabaseSync } from 'node:sqlite';
import { clubPlayerHistories } from '#server/baseball/league/workload/history/player-history';
import type { RotationPolicy } from '#simulation/models/lineup-policy';
import type { PlayerWorkloadGame } from './history/player-history.ts';

export interface RotationWorkload {
  readonly policy: RotationPolicy;
  readonly nextStart?: number;
  readonly outings: ReadonlyMap<
    string,
    { readonly gamesAgo: number; readonly at: number | null; readonly started: boolean }
  >;
}

export function readRotationWorkload(
  database: DatabaseSync,
  club: string,
  season: string,
  policy: RotationPolicy,
  nextStart?: number,
): RotationWorkload {
  const rows = database
    .prepare(
      `
    WITH recent AS (
      SELECT CASE WHEN g.home_team_id=$club THEN 'home' ELSE 'away' END AS side, r.box_score,
        g.scheduled_at AS at, row_number() OVER (ORDER BY g.slate DESC,g.slot DESC,g.id DESC) AS gamesAgo
      FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
      WHERE (
        (g.home_team_id=$club AND g.season_id=$season) OR
        (g.away_team_id=$club AND coalesce(g.away_season_id,g.season_id)=$season))
      ORDER BY gamesAgo LIMIT $games
    )
    SELECT gamesAgo,at,a.value ->> '$.playerId' AS id,a.value ->> '$.started' AS started
    FROM recent CROSS JOIN json_each(box_score,'$.' || side || '.pitchingAppearances') a
    WHERE a.value ->> '$.pitches'>0 AND (a.value ->> '$.started'=1 OR a.value ->> '$.pitches'>=$pitches)
    ORDER BY gamesAgo
  `,
    )
    .all({
      $club: club,
      $season: season,
      $games: policy.minimumStartGap,
      $pitches: policy.longOutingPitches,
    }) as { id: string; gamesAgo: number; at: number | null; started: number }[];
  const outings = new Map<string, { gamesAgo: number; at: number | null; started: boolean }>();
  for (const row of rows) {
    const previous = outings.get(row.id);
    // A short relief outing stays relevant without hiding the earlier start.
    if (!previous || (row.started && !previous.started && !isRested(row, policy, nextStart))) {
      outings.set(row.id, { gamesAgo: row.gamesAgo, at: row.at, started: Boolean(row.started) });
    }
  }
  for (const [id, history] of clubPlayerHistories(database, club, season)) {
    outings.delete(id);
    const outing = historyOuting(history, policy, nextStart);
    if (outing) outings.set(id, outing);
  }
  return { policy, nextStart, outings };
}

function historyOuting(
  history: readonly PlayerWorkloadGame[],
  policy: RotationPolicy,
  nextStart?: number,
) {
  let previous: RotationWorkload['outings'] extends ReadonlyMap<string, infer T>
    ? T | undefined
    : never;
  for (const [index, game] of history.slice(0, policy.minimumStartGap).entries()) {
    if (!game.pitches || (!game.started && game.pitches < policy.longOutingPitches)) continue;
    const row = { gamesAgo: index + 1, at: game.at, started: game.started };
    if (!previous || (row.started && !previous.started && !isRested(row, policy, nextStart)))
      previous = row;
  }
  return previous;
}

export function canStartWithHistory(
  history: readonly PlayerWorkloadGame[],
  workload: RotationWorkload,
) {
  const outing = historyOuting(history, workload.policy, workload.nextStart);
  return !outing || isRested(outing, workload.policy, workload.nextStart);
}

export function canStart(id: string, { policy, nextStart, outings }: RotationWorkload) {
  const recent = outings.get(id);
  return !recent || isRested(recent, policy, nextStart);
}

function isRested(
  recent: { gamesAgo: number; at: number | null; started: number | boolean },
  policy: RotationPolicy,
  nextStart?: number,
) {
  if (nextStart !== undefined && recent.at !== null) {
    return (
      nextStart - recent.at >=
      (recent.started ? policy.minimumStartHours : policy.minimumReliefHours) * 3_600_000
    );
  }
  return recent.gamesAgo >= (recent.started ? policy.minimumStartGap : policy.minimumReliefGap);
}
