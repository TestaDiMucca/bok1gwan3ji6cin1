import type { ExhibitionTeam, Player } from '#models/exhibition';
import type { PlayerQuirkKey } from '#models/differentiation';
import { quirkStrength } from './quirks.ts';

/** An active Enforcer prevents these player effects for their club. */
export function enforcedStrength(
  player: Pick<Player, 'quirks'>,
  key: Extract<PlayerQuirkKey, 'prankster' | 'toxic' | 'volatile'>,
  team: Pick<ExhibitionTeam, 'managerQuirks' | 'managerAbsent'>,
) {
  const enforcer =
    !team.managerAbsent &&
    team.managerQuirks?.some((quirk) => quirk.key === 'enforcer' && quirk.strength > 0);
  return enforcer ? 0 : quirkStrength(player, key);
}
