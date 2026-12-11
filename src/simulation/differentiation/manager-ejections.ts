import { randomFor } from '#helpers/generation/selection';
import type { ExhibitionTeam } from '#models/exhibition';
import type { GameEjection, GameManagerEjection } from '#models/game-result';
import { managerQuirksConflict } from '#models/manager-quirks';
import { managerQuirkStrength } from '#simulation/decisions/managers/personalities/policy';

type Manager = Pick<
  ExhibitionTeam,
  'managerAbsent' | 'managerQuirks' | 'managerQuirkTuning' | 'managerStrategy'
>;

export function mediatorPreventsPlayerEjection(input: {
  readonly playerEjection: GameEjection;
  readonly manager: Manager;
  readonly seed: number;
  readonly sequence: number;
}): boolean {
  const { playerEjection, manager, seed, sequence } = input;
  if (manager.managerAbsent) return false;
  const managerId = manager.managerStrategy?.managerId;
  if (!managerId) return false;

  const mediator = managerQuirkStrength(manager.managerQuirks, 'mediator') > 0;
  const hothead = managerQuirkStrength(manager.managerQuirks, 'hothead') > 0;
  if (!mediator || (hothead && managerQuirksConflict('mediator', 'hothead'))) return false;

  const chance = manager.managerQuirkTuning?.mediator?.ejectionNegationChance;
  if (!validChance(chance, 'mediator')) return false;
  return (
    randomFor(
      seed,
      `${sequence}/manager/mediator-negation-v1/${playerEjection.side}/${managerId}`,
    )() < chance
  );
}

export function managerHotheadEjection(input: {
  readonly playerEjection: GameEjection;
  readonly manager: Manager;
  readonly seed: number;
  readonly sequence: number;
}): GameManagerEjection | undefined {
  const { playerEjection, manager, seed, sequence } = input;
  if (manager.managerAbsent) return undefined;
  const managerId = manager.managerStrategy?.managerId;
  if (!managerId) return undefined;
  if (
    managerQuirkStrength(manager.managerQuirks, 'hothead') === 0 ||
    (managerQuirkStrength(manager.managerQuirks, 'mediator') > 0 &&
      managerQuirksConflict('mediator', 'hothead'))
  )
    return undefined;
  const chance = manager.managerQuirkTuning?.hothead?.managerEjectionChance;
  if (!validChance(chance, 'hothead')) return undefined;
  if (
    randomFor(
      seed,
      `${sequence}/manager/hothead-ejection-v1/${playerEjection.side}/${managerId}`,
    )() >= chance
  )
    return undefined;
  return {
    side: playerEjection.side,
    managerId,
    reason: 'afterPlayerEjection',
  };
}

function validChance(chance: number | undefined, quirk: 'mediator' | 'hothead'): chance is number {
  if (chance === undefined) return false;
  if (!Number.isFinite(chance) || chance < 0 || chance > 1)
    throw new Error(`Invalid manager ${quirk} ejection tuning.`);
  return true;
}
