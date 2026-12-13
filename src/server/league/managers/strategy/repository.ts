import { initialPitchingEvidence } from './pitching-observations.ts';
import {
  pitcherProjection,
  pitcherValue,
} from '#simulation/decisions/managers/strategy/rotation/evidence';
import { reconcilePlan } from '#simulation/decisions/managers/strategy/state';
import type { DatabaseSync } from 'node:sqlite';
import type { LeagueTeamDetail } from '#models/league/league';
import {
  neutralManagerTraits,
  type ManagerIdentity,
  type ManagerTraits,
} from '#models/league/manager';
import type {
  FrozenManagerStrategy,
  ManagerWorkingPlan,
  ManagerStrategyTuning,
  StrategyPolicy,
} from '#models/league/manager-strategy';
import type { LineupPolicy } from '#simulation/models/lineup-policy';
import { strategyPolicy } from '#simulation/decisions/managers/strategy/policy';

type Roster = Pick<
  LeagueTeamDetail,
  'team' | 'lineup' | 'bench' | 'rotation' | 'bullpen' | 'injuredList' | 'park'
>;
export function prepareManagerStrategy<T extends Roster>(
  db: DatabaseSync,
  roster: T,
  season: string,
  manager: ManagerIdentity | undefined,
  policy: LineupPolicy | undefined,
  quirks: boolean,
  tuning?: ManagerStrategyTuning,
  composedPolicy?: StrategyPolicy,
) {
  if (!tuning || !policy) return roster;
  let plan = workingPlan(db, roster, season, manager);
  if (tuning.rotation && !plan.pitchingEvidence)
    plan = {
      ...plan,
      pitchingEvidence: initialPitchingEvidence(
        db,
        roster.team.id,
        tuning.rotation.observationGames,
        tuning.rotation.recentStarts,
      ),
    };
  const traits = manager?.traits ?? neutralManagerTraits;
  const baseStrategy = {
    policy: frozenPolicy(
      composedPolicy,
      policy,
      tuning,
      traits,
      quirks ? manager?.quirks : undefined,
    ),
    managerId: manager?.id ?? null,
    managerRevision: manager?.revision ?? 0,
    traits,
    plan,
    ...pitchingContext(roster, tuning),
  };
  const strategy = rankOpeningRotation({ ...baseStrategy, plan });
  const pool = [...roster.lineup, ...roster.bench];
  const lineup = plan.lineup.flatMap((entry) => {
    const player = pool.find((p) => p.id === entry.id);
    return player ? [{ ...player, position: entry.position }] : [];
  });
  const usePlan =
    lineup.length === roster.lineup.length &&
    new Set(lineup.map((p) => p.id)).size === lineup.length;
  const selected = usePlan ? lineup : roster.lineup;
  const used = new Set(selected.map((p) => p.id));
  return {
    ...roster,
    lineup: selected,
    bench: pool.filter((p) => !used.has(p.id)),
    team: { ...roster.team, managerStrategy: strategy },
  };
}

function rankOpeningRotation(strategy: FrozenManagerStrategy): FrozenManagerStrategy {
  const { plan } = strategy;
  if (plan.completedGames !== 0 || !strategy.policy.tuning.rotation) return strategy;
  const rotation = [...plan.rotation].sort(
    (left, right) =>
      pitcherValue(right, strategy) - pitcherValue(left, strategy) ||
      plan.rotation.indexOf(left) - plan.rotation.indexOf(right),
  );
  return { ...strategy, plan: { ...plan, rotation, nextDue: rotation } };
}

export function resetManagerWorkingPlan(
  roster: Roster,
  manager: ManagerIdentity,
  previous?: ManagerWorkingPlan,
): ManagerWorkingPlan {
  const baseline = reconcilePlan(undefined, {
    lineup: roster.lineup.map(({ id, position }) => ({ id, position })),
    rotation: roster.rotation.map((p) => p.id),
    pool: [...roster.lineup, ...roster.bench],
    managerId: manager.id,
    managerRevision: manager.revision ?? 0,
  });
  // The next preparation rebuilds this derived evidence from committed game history.
  return {
    ...baseline,
    completedGames: previous?.completedGames ?? 0,
    workingRevision: (previous?.workingRevision ?? 0) + 1,
    temporaryAt: undefined,
    deferredStarts: undefined,
  };
}

function frozenPolicy(
  prepared: StrategyPolicy | undefined,
  base: LineupPolicy,
  tuning: ManagerStrategyTuning,
  traits: ManagerTraits,
  quirks: ManagerIdentity['quirks'],
): StrategyPolicy {
  return prepared ?? strategyPolicy(base, tuning, traits, quirks);
}

function workingPlan(
  db: DatabaseSync,
  roster: Roster,
  season: string,
  manager: ManagerIdentity | undefined,
): ManagerWorkingPlan {
  const row = db
    .prepare('SELECT plan FROM manager_working_plans WHERE season_id=? AND team_id=?')
    .get(season, roster.team.id);
  const saved = row ? (JSON.parse(String(row.plan)) as ManagerWorkingPlan) : undefined;
  return reconcilePlan(saved, {
    lineup: roster.lineup.map(({ id, position }) => ({ id, position })),
    rotation: roster.rotation.map((p) => p.id),
    pool: [...roster.lineup, ...roster.bench],
    managerId: manager?.id ?? null,
    managerRevision: manager?.revision ?? 0,
  });
}

function pitchingContext(roster: Roster, tuning: ManagerStrategyTuning) {
  if (!tuning.rotation) return {};
  const rotation = tuning.rotation;
  return {
    pitcherQuality: Object.fromEntries(
      [...roster.rotation, ...roster.bullpen].map((pitcher) => [
        pitcher.id,
        pitcherProjection(pitcher, rotation),
      ]),
    ),
    injuredPitchers: (roster.injuredList ?? []).map((pitcher) => pitcher.id),
  };
}
