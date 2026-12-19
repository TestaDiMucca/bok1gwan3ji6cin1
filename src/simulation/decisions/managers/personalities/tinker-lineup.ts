import type { ExhibitionTeam } from '#models/exhibition';
import { randomFor } from '#helpers/generation/selection';
import {
  moveBatter,
  weakestBatterSlot,
  type OrderTuning,
} from '#simulation/decisions/managers/batting-order';
import { managerQuirkStrength } from './policy.ts';

export function tinkerBattingOrder(
  team: ExhibitionTeam,
  seed: number,
  continuous: boolean,
  tuning?: OrderTuning,
): ExhibitionTeam {
  const chance = team.managerQuirkTuning?.tinker?.weakestEighthChance;
  if (
    continuous ||
    team.managerAbsent ||
    !managerQuirkStrength(team.managerQuirks, 'tinker') ||
    chance === undefined ||
    !Number.isFinite(chance) ||
    chance <= 0
  )
    return team;
  const weakest = weakestBatterSlot(team, tuning);
  if (
    weakest < 0 ||
    weakest === 7 ||
    randomFor(seed, `manager/${team.id}/tinker-weakest-eighth-v1`)() >= chance
  )
    return team;
  return moveBatter(team, weakest, 7);
}
