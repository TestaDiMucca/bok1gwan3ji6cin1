import type { LeagueTeamDetail } from '#models/league/league';
import type { FrozenManagerStrategy, ManagerWorkingPlan } from '#models/league/manager-strategy';
import type { LineupPolicy, LineupWorkload } from '#simulation/models/lineup-policy';
import type { ExhibitionTeam, LineupPlayer, Position } from '#models/exhibition';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';
import { chooseStrategicLineup } from '#simulation/decisions/managers/strategy/lineup/selection';
import { pitcherValue } from '#simulation/decisions/managers/strategy/rotation/evidence';
import { managerQuirkStrength } from '#simulation/decisions/managers/personalities/policy';

type ShuffleRoster = Pick<LeagueTeamDetail, 'lineup' | 'bench' | 'rotation' | 'injuredList'>;

/** Pitching scout percentiles by player ID; absent when the report is not ready. */
export type ScoutPercentiles = Readonly<Record<string, number>>;

/**
 * Generates a shuffled manager plan based on the given strategy, team, roster, workload, and policy.
 * Ensures that the lineup is healthy and eligible, and ranks the rotation accordingly.
 */
export function shuffledManagerPlan(
  strategy: FrozenManagerStrategy,
  baseTeam: ExhibitionTeam,
  roster: ShuffleRoster,
  workload: LineupWorkload,
  policy: LineupPolicy,
  scoutPercentiles: ScoutPercentiles = {},
): ManagerWorkingPlan {
  const unavailable = new Set(roster.injuredList?.map(({ id }) => id));
  const pool = [...roster.lineup, ...roster.bench].filter(({ id }) => !unavailable.has(id));
  const lineup = healthyLineup(strategy.plan.lineup, pool);
  if (!lineup) throw new Error('The club does not have a healthy, eligible lineup to shuffle.');

  const used = new Set(lineup.map(({ id }) => id));
  const team = {
    ...baseTeam,
    lineup,
    available: {
      ...baseTeam.available,
      bench: pool.filter(({ id }) => !used.has(id)),
      relief: baseTeam.available?.relief ?? [],
    },
    managerStrategy: { ...strategy, plan: { ...strategy.plan, lineup: asPreferences(lineup) } },
  };
  const selection = chooseStrategicLineup(team, {
    phase: 'regular',
    policy,
    opposingHand: 'right',
    workload,
  });
  const rankedRotation = rankRotation(
    strategy,
    roster.rotation,
    unavailable,
    baseTeam.managerQuirks,
    scoutPercentiles,
  );
  return {
    ...strategy.plan,
    lineup: selection.strategy.preferredLineup ?? asPreferences(lineup),
    rotation: rankedRotation,
    nextDue: reorderDue(strategy.plan.nextDue, rankedRotation),
    workingRevision: (strategy.plan.workingRevision ?? 0) + 1,
  };
}

function healthyLineup(
  preferred: readonly { readonly id: string; readonly position: Position }[],
  pool: readonly LineupPlayer[],
) {
  if (preferred.length !== 9) return undefined;
  const used = new Set<string>();
  const output: LineupPlayer[] = [];
  function assign(slot: number): boolean {
    if (slot === preferred.length) return true;
    const entry = preferred[slot];
    const requested = pool.find(({ id }) => id === entry.id);
    const candidates = [
      ...(requested ? [requested] : []),
      ...pool.filter(({ id }) => id !== requested?.id),
    ];
    for (const player of candidates) {
      if (used.has(player.id) || !canCover(player, entry.position)) continue;
      used.add(player.id);
      output[slot] = { ...player, position: entry.position };
      if (assign(slot + 1)) return true;
      used.delete(player.id);
    }
    return false;
  }
  return assign(0) ? output : undefined;
}

/**
 * Ranks the rotation of starting pitchers based on their value and availability.
 * Ensures that healthy pitchers are prioritized and unavailable pitchers are placed at the end.
 *
 * Value is defined by the pitcher's projected performance according to the manager's strategy and tuning.
 * Higher performance is determined by the following criteria:
 * - Pitchers with higher projected value based on the manager's strategy and tuning are ranked higher.
 * - In case of a tie, the original order in the manager's rotation is used as a tiebreaker.
 */
function rankRotation(
  strategy: FrozenManagerStrategy,
  roster: ShuffleRoster['rotation'],
  unavailable: ReadonlySet<string>,
  quirks: ExhibitionTeam['managerQuirks'],
  scoutPercentiles: ScoutPercentiles,
) {
  const value = rotationValue(strategy, quirks, scoutPercentiles);
  const pitchers = new Map(roster.map((pitcher) => [pitcher.id, pitcher]));
  const healthy = strategy.plan.rotation.filter((id) => pitchers.has(id) && !unavailable.has(id));
  if (!healthy.length) throw new Error('The club has no healthy starting pitchers to shuffle.');
  const ordered = [...healthy].sort(
    (left, right) =>
      value(right) - value(left) ||
      strategy.plan.rotation.indexOf(left) - strategy.plan.rotation.indexOf(right),
  );
  return [
    ...ordered,
    ...strategy.plan.rotation.filter((id) => unavailable.has(id) || !pitchers.has(id)),
  ];
}

/**
 * Team-first managers weigh runs allowed above single events such as strikeouts and home runs.
 * Well-researched managers blend in the pitching scout grade when it is available.
 */
export function rotationValue(
  strategy: FrozenManagerStrategy,
  quirks: ExhibitionTeam['managerQuirks'],
  scoutPercentiles: ScoutPercentiles,
) {
  const tuning = strategy.policy.tuning.rotation;
  const teamFirst = managerQuirkStrength(quirks, 'teamFirst');
  const researched = managerQuirkStrength(quirks, 'wellResearched');
  const adjusted =
    tuning && teamFirst > 0
      ? {
          ...strategy,
          policy: {
            ...strategy.policy,
            tuning: {
              ...strategy.policy.tuning,
              rotation: {
                ...tuning,
                runWeight:
                  tuning.runWeight * (1 + teamFirst * ((tuning.teamFirstRunScale ?? 1) - 1)),
                opportunityWeight:
                  tuning.opportunityWeight *
                  (1 - teamFirst * (1 - (tuning.teamFirstSingleEventScale ?? 1))),
                homeRunWeight:
                  tuning.homeRunWeight *
                  (1 - teamFirst * (1 - (tuning.teamFirstSingleEventScale ?? 1))),
              },
            },
          },
        }
      : strategy;
  return (id: string) => {
    const base = pitcherValue(id, adjusted);
    const percentile = scoutPercentiles[id];
    if (!tuning?.scoutGradeSpread || researched <= 0 || percentile === undefined) return base;
    const graded = tuning.baselineOutRate + ((percentile - 50) / 100) * tuning.scoutGradeSpread;
    return base + (graded - base) * researched;
  };
}

function reorderDue(due: readonly string[], rotation: readonly string[]) {
  const positions = new Map(rotation.map((id, index) => [id, index]));
  return [...due].sort(
    (left, right) =>
      (positions.get(left) ?? Number.MAX_SAFE_INTEGER) -
        (positions.get(right) ?? Number.MAX_SAFE_INTEGER) || due.indexOf(left) - due.indexOf(right),
  );
}

function asPreferences(lineup: readonly LineupPlayer[]) {
  return lineup.map(({ id, position }) => {
    if (position === 'P')
      throw new Error('The saved manager plan contains an invalid pitcher slot.');
    return { id, position };
  });
}
