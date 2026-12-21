import { reviewRotation } from '#simulation/decisions/managers/strategy/rotation/review';
import { wasPlayed } from '#server/baseball/league/analysis/postgame';
import type { DatabaseSync } from 'node:sqlite';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { GameResult } from '#models/game-result';
import type { WriteStatement } from '#server/infrastructure/storage/write-queue';
import type { FrozenManagerStrategy, ManagerWorkingPlan } from '#models/league/manager-strategy';

export function strategyPreparationWrites(frozen: FrozenGame): WriteStatement[] {
  return (['away', 'home'] as const).flatMap((side) => {
    const strategy = frozen.fixture[side].managerStrategy;
    const season = frozen.analysis?.[side].seasonId;
    if (!strategy || !season) return [];
    return [
      {
        sql: `INSERT INTO manager_working_plans(season_id,team_id,plan) VALUES(?,?,?)
          ON CONFLICT(season_id,team_id) DO UPDATE SET plan=excluded.plan
          WHERE json_extract(manager_working_plans.plan,'$.completedGames')=json_extract(excluded.plan,'$.completedGames')
          AND coalesce(json_extract(manager_working_plans.plan,'$.workingRevision'),0)=coalesce(json_extract(excluded.plan,'$.workingRevision'),0)
          AND manager_working_plans.plan<>excluded.plan`,
        values: [season, frozen.fixture[side].id, JSON.stringify(strategy.plan)],
      },
    ];
  });
}
export function commitManagerStrategy(
  db: DatabaseSync,
  gameId: string,
  frozen: FrozenGame,
  result: GameResult,
) {
  if (!db.isTransaction) throw new Error('Manager strategy finals require a transaction.');
  for (const side of ['away', 'home'] as const) {
    const team = frozen.fixture[side],
      strategy = team.managerStrategy,
      season = frozen.analysis?.[side].seasonId;
    if (!strategy || !season) continue;
    if (
      !db
        .prepare(
          'INSERT INTO manager_strategy_receipts(game_id,team_id) VALUES(?,?) ON CONFLICT DO NOTHING',
        )
        .run(gameId, team.id).changes
    )
      continue;
    if (!wasPlayed(result)) continue;
    const row = db
      .prepare('SELECT plan FROM manager_working_plans WHERE season_id=? AND team_id=?')
      .get(season, team.id);
    if (!row) continue;
    const current = JSON.parse(String(row.plan)) as ManagerWorkingPlan;
    if (
      current.baseline !== strategy.plan.baseline ||
      current.completedGames !== strategy.plan.completedGames
    )
      continue;
    if ((current.workingRevision ?? 0) !== (strategy.plan.workingRevision ?? 0)) {
      // Keep the reset plan while still advancing the clock for this completed game.
      db.prepare('UPDATE manager_working_plans SET plan=? WHERE season_id=? AND team_id=?').run(
        JSON.stringify({ ...current, completedGames: current.completedGames + 1 }),
        season,
        team.id,
      );
      continue;
    }
    const countsStats = result.forfeit?.countsStats !== false;
    const handedOff = result.managerEjections?.some((e) => e.side === side && e.actingCoachId);
    const review = handedOff
      ? { plan: strategy.plan, performanceChanges: 0 }
      : finalPitching(strategy, result, side, countsStats);
    const next = completedPlan({ ...strategy, plan: review.plan }, countsStats);
    if (review.performanceChanges)
      creditRotationReview(
        db,
        gameId,
        side,
        season,
        team.id,
        strategy.managerId,
        review.performanceChanges,
      );
    db.prepare('UPDATE manager_working_plans SET plan=? WHERE season_id=? AND team_id=?').run(
      JSON.stringify(next),
      season,
      team.id,
    );
  }
}
export function completedPlan(
  strategy: FrozenManagerStrategy,
  countsStats: boolean,
): ManagerWorkingPlan {
  const plan = strategy.plan,
    games = plan.completedGames + 1;
  const changedAt = { ...plan.changedAt };
  const temporaryAt = { ...plan.temporaryAt };
  for (const id of strategy.temporaryChanges ?? []) temporaryAt[id] = games;
  if (countsStats) for (const id of strategy.persistentChanges ?? []) changedAt[id] = games;
  return {
    ...plan,
    completedGames: games,
    changedAt,
    temporaryAt,
    lineup: countsStats ? (strategy.preferredLineup ?? plan.lineup) : plan.lineup,
  };
}

function creditRotationReview(
  db: DatabaseSync,
  game: string,
  side: 'away' | 'home',
  season: string,
  team: string,
  manager: string | null,
  count: number,
) {
  if (!manager) return;
  db.prepare(
    `UPDATE league_game_results SET manager_moves=json_set(manager_moves,?,coalesce(json_extract(manager_moves,?),0)+?) WHERE game_id=? AND manager_moves IS NOT NULL`,
  ).run(`$.${side}.rotationChanges`, `$.${side}.rotationChanges`, count, game);
  db.prepare(
    `UPDATE manager_stats SET rotation_changes=rotation_changes+? WHERE season_id=? AND team_id=? AND manager_id=? AND phase=(SELECT phase FROM scheduled_games WHERE id=?)`,
  ).run(count, season, team, manager, game);
}

function finalPitching(
  strategy: FrozenManagerStrategy,
  result: GameResult,
  side: 'away' | 'home',
  countsStats: boolean,
) {
  const injured = [
    ...(strategy.injuredPitchers ?? []),
    ...(result.injuries ?? [])
      .filter((injury) => injury.side === side)
      .map((injury) => injury.playerId),
  ];
  return reviewRotation(strategy, result[side].pitchingAppearances ?? [], injured, countsStats);
}
