import type { ExhibitionTeam, OpeningLineupChange } from '#models/exhibition';
import { battingOrder } from '#simulation/rules/assignments';
import { battingValue } from './manager.ts';
import { randomFor } from '#helpers/generation/selection';
import { battingProjection } from './pregame-lineup.ts';
import { pitcherBattingProfile } from './emergency-pitcher.ts';
import type { SimulationTuning } from '#simulation/models/tuning';
import type { LineupPlayer } from '#models/exhibition';

export type OrderTuning = Pick<
  SimulationTuning,
  'batter' | 'fairBall' | 'pitcherBatting' | 'pitching'
>;

export function preferWeakestNinth(
  team: ExhibitionTeam,
  seed: number,
  chance?: number,
  tuning?: OrderTuning,
) {
  if (team.managerAbsent || chance === undefined || !Number.isFinite(chance) || chance <= 0)
    return team;
  const weakest = weakestBatterSlot(team, tuning);
  if (
    weakest < 0 ||
    weakest === 8 ||
    randomFor(seed, `manager/${team.id}/weakest-ninth-v1`)() >= chance
  )
    return team;
  return moveBatter(team, weakest, 8);
}

export function weakestBatterSlot(team: ExhibitionTeam, tuning?: OrderTuning) {
  const order = battingOrder(team);
  if (order.length !== 9 || order.some((player) => !player)) return -1;
  const values = order.map((player) => orderValue(player!, tuning));
  let weakest = 0;
  for (let slot = 1; slot < order.length; slot++) {
    if (values[slot] < values[weakest]) weakest = slot;
  }
  return weakest;
}

function orderValue(player: LineupPlayer, tuning?: OrderTuning) {
  if (!tuning) return battingValue(player);
  const projection = battingProjection(player);
  const profile = pitcherBattingProfile(tuning.pitcherBatting, player, true, tuning);
  if (!profile) return projection.onBase + projection.slugging;
  // Adjust the batting projection for the contact rates used when this pitcher bats.
  const zone = tuning.pitching.zoneRate;
  const pitcherZone = Math.min(1, zone + profile.zoneRateBoost);
  const ordinary =
    zone * tuning.batter.zoneContactRate + (1 - zone) * tuning.batter.chaseContactRate;
  const contact =
    pitcherZone * profile.batting.zoneContactRate +
    (1 - pitcherZone) * profile.batting.chaseContactRate;
  return projection.onBase + projection.slugging + contact - ordinary;
}

export function moveBatter(team: ExhibitionTeam, from: number, to: number): ExhibitionTeam {
  const player = battingOrder(team)[from];
  if (!player || from === to) return team;
  const slots = Array.from({ length: 9 }, (_, index) => index);
  slots.splice(to, 0, slots.splice(from, 1)[0]);
  const change: OpeningLineupChange = {
    reason: 'battingOrder',
    player: { id: player.id, name: player.name },
    position: player.position,
    battingSlot: to + 1,
  };
  const assignments = team.assignments;
  return {
    ...team,
    lineup: slots.map((slot) => team.lineup[slot]),
    ...(assignments && {
      assignments: {
        ...assignments,
        battingOrder: slots.map((slot) => assignments.battingOrder[slot]),
        ...(assignments.pitcherSlot !== undefined && {
          pitcherSlot: slots.indexOf(assignments.pitcherSlot),
        }),
        ...(assignments.dh && {
          dh: { ...assignments.dh, slot: slots.indexOf(assignments.dh.slot) },
        }),
      },
    }),
    openingChanges: [...(team.openingChanges ?? []), change],
  };
}
