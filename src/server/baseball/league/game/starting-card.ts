import type {
  AvailablePitcher,
  ExhibitionTeam,
  FieldingPosition,
  LineupPlayer,
  OpeningLineupChange,
  Position,
} from '#models/exhibition';
import type { LeaguePitcher, LeagueTeamDetail } from '#models/league/league';
import {
  choosePregameLineup,
  experimentalPositionChange,
  type PregameContext,
} from '#simulation/decisions/managers/pregame-lineup';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';
import { canStart, type RotationWorkload } from '#server/baseball/league/workload/rotation-workload';
import { twoWayReserves } from './two-way.ts';
import type { StaffTuning } from '#simulation/models/manager-policy';
import type { PitchingPlan } from '#models/league/manager-strategy';
import { chooseStart } from '#simulation/decisions/managers/strategy/rotation/start';
import { chooseStrategicLineup } from '#simulation/decisions/managers/strategy/lineup/selection';
import { defenseValue } from '#simulation/decisions/managers/manager';
import { StartingCardUnavailable } from '#errors/custom-errors';

type Roster = Pick<
  LeagueTeamDetail,
  'team' | 'lineup' | 'rotation' | 'bench' | 'bullpen' | 'injuredList'
> & { readonly team: LeagueTeamDetail['team'] & Pick<ExhibitionTeam, 'managerStrategy'> };
export const fieldingPositions = [
  'C',
  '1B',
  '2B',
  '3B',
  'SS',
  'LF',
  'CF',
  'RF',
] as const satisfies readonly FieldingPosition[];

export function ensureDesignatedHitter(
  lineup: readonly LineupPlayer[],
  depthPool: readonly LineupPlayer[] = lineup,
) {
  if (lineup.some(({ position }) => position === 'DH')) return [...lineup];

  const used = new Set(lineup.map(({ id }) => id));
  const candidates =
    lineup.length === 8 &&
    fieldingPositions.every((position) => lineup.some((player) => player.position === position))
      ? depthPool.filter(
          ({ id, position }) => !used.has(id) && position !== 'P' && position !== 'DH',
        )
      : lineup.filter(
          (player) =>
            player.position !== 'P' &&
            player.position !== 'DH' &&
            fieldingPositions.every((position) =>
              lineup.some((other) => other.id !== player.id && other.position === position),
            ),
        );
  const hitter = [...candidates].sort(
    (left, right) =>
      positionDepth(right, depthPool) - positionDepth(left, depthPool) ||
      defenseValue(left) - defenseValue(right),
  )[0];
  if (!hitter)
    throw new StartingCardUnavailable(
      'The roster has no player who can fill a designated hitter role.',
    );
  const designatedHitter = { ...hitter, position: 'DH' as const };
  return used.has(hitter.id)
    ? lineup.map((player) => (player.id === hitter.id ? designatedHitter : player))
    : [...lineup, designatedHitter];
}

function positionDepth(player: LineupPlayer, pool: readonly LineupPlayer[]) {
  const position = player.position;
  if (position === 'P' || position === 'DH') return 0;
  return pool.filter((other) => other.id !== player.id && canCover(other, position)).length;
}

export function openWithLineup(
  team: ExhibitionTeam,
  roster: Roster,
  slot: number,
  context: PregameContext,
  recent: ReadonlyMap<string, number> = new Map(),
): ExhibitionTeam {
  const injured = new Set(roster.injuredList?.map(({ id }) => id));
  const changes = requiredChanges(team, roster, slot, injured);
  return team.managerStrategy
    ? openWithStrategicLineup(team, context, recent, changes)
    : openWithManagerLineup(team, context, recent, changes);
}

function openWithStrategicLineup(
  team: ExhibitionTeam,
  context: PregameContext,
  recent: ReadonlyMap<string, number>,
  changes: readonly OpeningLineupChange[],
) {
  const selected = chooseStrategicLineup(team, context);
  const experimental = tryExperimentalLineup(team, selected.lineup, context);
  const lineup = experimental?.lineup ?? selected.lineup;
  const used = new Set([...lineup.map((p) => p.id), team.startingPitcher.id]);
  return {
    ...team,
    lineup,
    managerStrategy: selected.strategy,
    openingChanges: [...changes, ...selected.changes, ...(experimental?.changes ?? [])],
    available: twoWayReserves(
      selected.bench.filter((p) => !used.has(p.id)),
      (team.available?.relief ?? []).filter((p) => !used.has(p.id)),
      recent,
    ),
  };
}

function openWithManagerLineup(
  team: ExhibitionTeam,
  context: PregameContext,
  recent: ReadonlyMap<string, number>,
  changes: readonly OpeningLineupChange[],
) {
  const adjustment = choosePregameLineup(team, context);
  const experimental = tryExperimentalLineup(team, adjustment?.lineup ?? team.lineup, context);
  const lineup = experimental?.lineup ?? adjustment?.lineup ?? team.lineup;
  if (!adjustment && !experimental) return { ...team, openingChanges: changes };
  const used = new Set([...lineup.map(({ id }) => id), team.startingPitcher.id]);
  const reserves = twoWayReserves(
    (adjustment?.bench ?? team.available?.bench ?? []).filter(({ id }) => !used.has(id)),
    (team.available?.relief ?? []).filter(({ id }) => !used.has(id)),
    recent,
  );
  return {
    ...team,
    lineup,
    openingChanges: [
      ...changes,
      ...(adjustment ? [adjustment.change, ...(adjustment.extraChanges ?? [])] : []),
      ...(experimental?.changes ?? []),
    ],
    available: reserves,
  };
}

function tryExperimentalLineup(
  team: ExhibitionTeam,
  lineup: readonly LineupPlayer[],
  context: PregameContext,
) {
  return experimentalPositionChange(
    { ...team, lineup },
    context.seed,
    context.policy.experimentalPositionChance ?? 0,
  );
}

function requiredChanges(
  team: ExhibitionTeam,
  preferred: Roster,
  slot: number,
  injured: ReadonlySet<string>,
) {
  const changes: OpeningLineupChange[] = [];
  const plan = team.managerStrategy?.pitchingPlan;
  const nominal = plan
    ? preferred.rotation.find((p) => p.id === plan.dueId)
    : preferred.rotation[slot];
  if (nominal && nominal.id !== team.startingPitcher.id) {
    const change = requiredChange(team.startingPitcher, nominal, 'P', injured);
    changes.push(
      plan && (plan.reason === 'performance' || plan.reason === 'rest')
        ? { ...change, reason: plan.reason === 'performance' ? 'performance' : 'rest' }
        : change,
    );
  }
  for (const player of team.lineup) {
    const original = preferred.lineup.find(({ position }) => position === player.position);
    if (original && original.id !== player.id)
      changes.push(requiredChange(player, original, player.position, injured));
  }
  return changes;
}

function requiredChange(
  player: OpeningLineupChange['player'],
  outgoing: OpeningLineupChange['player'],
  position: OpeningLineupChange['position'],
  injured: ReadonlySet<string>,
): OpeningLineupChange {
  return {
    reason: injured.has(outgoing.id) ? 'injury' : 'availability',
    player: { id: player.id, name: player.name },
    replaces: { id: outgoing.id, name: outgoing.name },
    position,
  };
}

export function startingCard(
  roster: Roster,
  rotationSlot: number,
  dh: boolean,
  recent: ReadonlyMap<string, number>,
  workload?: RotationWorkload,
  staff?: StaffTuning,
): ExhibitionTeam & { startingPitcher: LeaguePitcher } {
  const unavailable = new Set(roster.injuredList?.map(({ id }) => id));
  const healthy = ({ id }: { id: string }) => !unavailable.has(id);
  const { starter, relief, plan } = startingStaff(roster, rotationSlot, recent, workload, staff);
  if (!starter) throw new StartingCardUnavailable(`${roster.team.name} has no available pitcher.`);
  const preferred = roster.lineup.filter(({ position }) => dh || position !== 'DH');
  const bench = roster.bench.filter(healthy);
  const assigned = assignVacancies(preferred, bench, healthy);
  if (!assigned)
    throw new StartingCardUnavailable(`${roster.team.name} has no eligible starting lineup.`);
  const depthPool = [...roster.lineup.filter(healthy), ...bench];
  const withDh = dh
    ? ensureDesignatedHitter(assigned, depthPool)
    : assigned.length === 9
      ? ensureDesignatedHitter(assigned, depthPool).filter(({ position }) => position !== 'DH')
      : assigned;
  const card = withDh;
  const starters = new Set(card.map(({ id }) => id));
  const available = twoWayReserves(
    [...bench, ...roster.lineup.filter(healthy)].filter(({ id }) => !starters.has(id)),
    relief,
    recent,
  );
  return {
    ...roster.team,
    ...(plan && { managerStrategy: { ...roster.team.managerStrategy!, pitchingPlan: plan } }),
    startingPitcher: starter,
    lineup: dh ? card : [...card, { ...starter, position: 'P' }],
    available,
  };
}

export function startingStaff(
  roster: Roster,
  slot: number,
  recent: ReadonlyMap<string, number>,
  workload?: RotationWorkload,
  staff?: StaffTuning,
) {
  const injured = new Set(roster.injuredList?.map(({ id }) => id));
  const healthy = ({ id }: { id: string }) => !injured.has(id);
  const ordered = [...roster.rotation.slice(slot), ...roster.rotation.slice(0, slot)];
  const rotation = ordered
    .filter(healthy)
    .map((pitcher) => staffPitcher(pitcher, 'starter', recent));
  const bullpen = roster.bullpen
    .map((pitcher, index) => staffPitcher(pitcher, index < 2 ? 'long' : 'short', recent))
    .filter(healthy);
  const nominal = rotation[0] ?? bullpen[0];
  const candidates = [...rotation, ...bullpen];
  const fallback = workload
    ? (candidates.find(({ id }) => canStart(id, workload)) ?? restedFallback(candidates, workload))
    : nominal;
  const { starter, plan } = strategicStaff(roster, candidates, fallback, workload, staff);
  const protection = new Set(
    workload
      ? protectionOrder(roster, ordered)
          .filter(({ id }) => id !== starter?.id && !injured.has(id))
          .slice(0, workload.policy.protectNext)
          .map(({ id }) => id)
      : [],
  );
  const relief = [...bullpen, ...rotation]
    .filter(({ id }) => id !== starter?.id)
    .map((pitcher) =>
      protection.has(pitcher.id) ? { ...pitcher, rotationProtected: true } : pitcher,
    );
  return { starter, relief, plan };
}

function restedFallback(
  staff: readonly (LeaguePitcher & AvailablePitcher)[],
  workload: RotationWorkload,
) {
  const readiness = (pitcher: AvailablePitcher) =>
    workload.outings.get(pitcher.id)?.gamesAgo ?? Infinity;
  return [...staff].sort(
    (left, right) =>
      readiness(right) - readiness(left) || (left.recentPitches ?? 0) - (right.recentPitches ?? 0),
  )[0];
}

function staffPitcher(
  player: LeaguePitcher,
  workloadRole: AvailablePitcher['workloadRole'],
  recent: ReadonlyMap<string, number>,
): LeaguePitcher & AvailablePitcher {
  const batting =
    player.twoWay?.role === 'batter'
      ? { battingProfile: player.twoWay.battingProfile, bats: player.twoWay.bats }
      : {};
  return { ...player, ...batting, workloadRole, recentPitches: recent.get(player.id) ?? 0 };
}

function assignVacancies(
  preferred: Roster['lineup'],
  bench: Roster['bench'],
  healthy: (player: LineupPlayer) => boolean,
) {
  const vacancies = defensiveSlots(preferred);
  const used = new Set<string>();
  function fill(slot: number, allowShuffle: boolean): LineupPlayer[] | undefined {
    if (slot === preferred.length) return [];
    const original = preferred[slot];
    const position: Position = vacancies[slot];
    const options =
      healthy(original) && !allowShuffle ? [original] : [original, ...bench, ...preferred];
    for (const player of options) {
      if (used.has(player.id) || !healthy(player) || !canCover(player, position)) continue;
      if (!allowShuffle && player !== original && preferred.includes(player)) continue;
      used.add(player.id);
      const rest = fill(slot + 1, allowShuffle);
      if (rest) return [{ ...player, position }, ...rest];
      used.delete(player.id);
    }
    return undefined;
  }
  return fill(0, false) ?? fill(0, true);
}

/** Assignments retain natural positions; repair duplicate slots through trained coverage. */
function defensiveSlots(preferred: Roster['lineup']): Position[] {
  const positions = preferred.map((player) => player.position);
  if (positions.length !== 8 && positions.length !== 9) return positions;
  const required: readonly Position[] =
    positions.length === 9 ? [...fieldingPositions, 'DH'] : fieldingPositions;
  if (positions.some((position) => !required.includes(position))) return positions;
  const missing = required.filter((position) => !positions.includes(position));
  const used = new Set<Position>();
  return positions.map((position) => {
    const selected = used.has(position) ? missing.shift()! : position;
    used.add(selected);
    return selected;
  });
}

function strategicStaff(
  roster: Roster,
  candidates: readonly ReturnType<typeof staffPitcher>[],
  fallback: ReturnType<typeof staffPitcher> | undefined,
  workload: RotationWorkload | undefined,
  staff: StaffTuning | undefined,
) {
  const strategy = roster.team.managerStrategy;
  const planned =
    strategy?.policy.tuning.rotation && staff
      ? chooseStart(
          strategy,
          candidates.map((pitcher) => ({
            pitcher,
            rotation: roster.rotation.some((p) => p.id === pitcher.id),
            rested: !workload || canStart(pitcher.id, workload),
          })),
          staff,
        )
      : undefined;
  const starter = planned
    ? (candidates.find((p) => p.id === planned.starter.id) ?? fallback)
    : fallback;
  const plan: PitchingPlan | undefined =
    planned?.plan ??
    (strategy?.policy.tuning.rotation && starter
      ? {
          version: 1,
          kind: 'shortage',
          reason: 'staffShortage',
          dueId: strategy.plan.nextDue[0] ?? null,
          starterId: starter.id,
          reliefOrder: [],
          rotationParticipants: roster.rotation.some((p) => p.id === starter.id)
            ? [starter.id]
            : [],
        }
      : undefined);
  return { starter, plan };
}

function protectionOrder(roster: Roster, ordered: Roster['rotation']) {
  const strategy = roster.team.managerStrategy;
  if (!strategy?.policy.tuning.rotation) return ordered.slice(1);
  return strategy.plan.nextDue.flatMap((id) =>
    roster.rotation.filter((pitcher) => pitcher.id === id),
  );
}
