import type {
  AvailablePitcher,
  ExhibitionTeam,
  LineupPlayer,
  OpeningLineupChange,
  Position,
} from '#models/exhibition';
import type { LeaguePitcher, LeagueTeamDetail } from '#models/league/league';
import {
  choosePregameLineup,
  type PregameContext,
} from '#simulation/decisions/managers/pregame-lineup';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';
import { canStart, type RotationWorkload } from '#server/league/workload/rotation-workload';
import { twoWayReserves } from './two-way.ts';

type Roster = Pick<
  LeagueTeamDetail,
  'team' | 'lineup' | 'rotation' | 'bench' | 'bullpen' | 'injuredList'
>;
export class StartingCardUnavailable extends Error {}

export function openWithLineup(
  team: ExhibitionTeam,
  roster: Roster,
  slot: number,
  context: PregameContext,
  recent: ReadonlyMap<string, number> = new Map(),
): ExhibitionTeam {
  const injured = new Set(roster.injuredList?.map(({ id }) => id));
  const changes = requiredChanges(team, roster, slot, injured);
  const adjustment = choosePregameLineup(team, context);
  if (!adjustment) return { ...team, openingChanges: changes };
  const used = new Set([...adjustment.lineup.map(({ id }) => id), team.startingPitcher.id]);
  const reserves = twoWayReserves(
    adjustment.bench.filter(({ id }) => !used.has(id)),
    (team.available?.relief ?? []).filter(({ id }) => !used.has(id)),
    recent,
  );
  return {
    ...team,
    lineup: adjustment.lineup,
    openingChanges: [...changes, adjustment.change, ...(adjustment.extraChanges ?? [])],
    available: reserves,
  };
}

function requiredChanges(
  team: ExhibitionTeam,
  preferred: Roster,
  slot: number,
  injured: ReadonlySet<string>,
) {
  const changes: OpeningLineupChange[] = [];
  const nominal = preferred.rotation[slot];
  if (nominal && nominal.id !== team.startingPitcher.id)
    changes.push(requiredChange(team.startingPitcher, nominal, 'P', injured));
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
): ExhibitionTeam & { startingPitcher: LeaguePitcher } {
  const unavailable = new Set(roster.injuredList?.map(({ id }) => id));
  const healthy = ({ id }: { id: string }) => !unavailable.has(id);
  const { starter, relief } = startingStaff(roster, rotationSlot, recent, workload);
  if (!starter) throw new StartingCardUnavailable(`${roster.team.name} has no available pitcher.`);
  const preferred = roster.lineup.filter(({ position }) => dh || position !== 'DH');
  const bench = roster.bench.filter(healthy);
  const card = assignVacancies(preferred, bench, healthy);
  if (!card)
    throw new StartingCardUnavailable(`${roster.team.name} has no eligible starting lineup.`);
  const starters = new Set(card.map(({ id }) => id));
  const available = twoWayReserves(
    [...bench, ...roster.lineup.filter(healthy)].filter(({ id }) => !starters.has(id)),
    relief,
    recent,
  );
  return {
    ...roster.team,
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
  const starter = workload
    ? (candidates.find(({ id }) => canStart(id, workload)) ?? restedFallback(candidates, workload))
    : nominal;
  const protection = new Set(
    workload
      ? ordered
          .slice(1)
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
  return { starter, relief };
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
  const vacancies = preferred.map((player) => player.position);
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
