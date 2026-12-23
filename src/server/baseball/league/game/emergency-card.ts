import type { AvailablePitcher, ExhibitionTeam, LineupPlayer, Position } from '#models/exhibition';
import type { LeagueTeamDetail } from '#models/league/league';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';
import { emergencyPitcher } from '#simulation/decisions/managers/emergency-pitcher';
import { startingStaff } from './starting-card.ts';
import type { RotationWorkload } from '#server/baseball/league/workload/rotation-workload';

type Club = Pick<
  LeagueTeamDetail,
  'team' | 'lineup' | 'rotation' | 'bench' | 'bullpen' | 'injuredList'
>;
const defensivePositions: readonly Position[] = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];

export function emergencyStartingCard(
  roster: Club,
  rotationSlot: number,
  dh: boolean,
  recent: ReadonlyMap<string, number>,
  workload?: RotationWorkload,
  positionPlayerGroundBallTendency?: number,
): { club: ExhibitionTeam; legal: boolean } {
  const injured = new Set(roster.injuredList?.map(({ id }) => id));
  const healthy = ({ id }: { id: string }) => !injured.has(id);
  const batters = [...roster.lineup, ...roster.bench].filter(healthy);
  const planned = workload && startingStaff(roster, rotationSlot, recent, workload);
  const staff = planned?.starter
    ? [planned.starter, ...planned.relief]
    : [
        ...roster.rotation.slice(rotationSlot),
        ...roster.rotation.slice(0, rotationSlot),
        ...roster.bullpen,
      ]
        .filter(healthy)
        .map((pitcher): AvailablePitcher => ({
          ...pitcher,
          trainedPitcher: true,
          workloadRole: roster.rotation.includes(pitcher) ? 'starter' : 'long',
          recentPitches: recent.get(pitcher.id) ?? 0,
        }));
  const injuredPitchers = [...roster.rotation, ...roster.bullpen].some(({ id }) => injured.has(id));
  const starter =
    staff[0] ??
    (batters[0] &&
      injuredPitchers &&
      emergencyPitcher(batters[0], {
        throws: batters[0].throws,
        positionPlayerGroundBallTendency,
      }));
  const available = batters.filter(({ id }) => id !== starter?.id);
  const useDh = dh && available.length >= 9;
  const positions: readonly Position[] = useDh ? [...defensivePositions, 'DH'] : defensivePositions;
  const defensiveArms: LineupPlayer[] = staff
    .slice(1)
    .map((pitcher) => ({ ...pitcher, position: 'P' }));
  const assignments = assignPositions(positions, [...available, ...defensiveArms], roster.lineup);
  const lineup = assignments ?? [];
  if (!useDh && starter) lineup.push({ ...starter, position: 'P' });
  const ids = new Set(lineup.map(({ id }) => id));
  return {
    legal: Boolean(starter && lineup.length === 9),
    club: {
      ...roster.team,
      lineup,
      startingPitcher: starter ?? { id: '', name: '', throws: 'right' },
      available: {
        bench: available.filter(({ id }) => !ids.has(id)),
        relief: staff.slice(1).filter(({ id }) => !ids.has(id)),
      },
    },
  };
}

function assignPositions(
  positions: readonly Position[],
  eligible: readonly LineupPlayer[],
  preferred: Club['lineup'],
) {
  const orders = new Map<number, { cost: number; lineup: LineupPlayer[] }>([
    [0, { cost: 0, lineup: [] }],
  ]);
  for (const player of eligible) {
    for (const [mask, card] of [...orders]) {
      for (const [slot, position] of positions.entries()) {
        if (mask & (1 << slot)) continue;
        if (position === 'DH' && player.position === 'P') continue;
        const unfamiliar = !canCover(player, position);
        const previous = preferred.findIndex(({ id }) => id === player.id);
        const cost =
          card.cost +
          (player.position === 'P' ? 1000 : 0) +
          (unfamiliar ? 100 : Number(player.position !== position) * 10) +
          (previous < 0 ? 4 : Number(preferred[previous].position !== position));
        const next = mask | (1 << slot);
        if ((orders.get(next)?.cost ?? Infinity) <= cost) continue;
        const lineup = [...card.lineup];
        lineup[slot] = { ...player, position, ...(unfamiliar && { unfamiliarPosition: true }) };
        orders.set(next, { cost, lineup });
      }
    }
  }
  return orders.get((1 << positions.length) - 1)?.lineup;
}
