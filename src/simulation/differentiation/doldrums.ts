import type { DoldrumsTuning } from '#data/differentiation/doldrums-tuning';
import type { Player, LineupPlayer } from '#models/exhibition';
import type { LeagueClass } from '#models/league/classification';
import type { TemporaryModifier } from '#models/differentiation';
import { randomFor } from '#helpers/generation/selection';
import { quirkStrength } from './quirks.ts';

const unit = (value: number) => Math.max(0, Math.min(1, value));

export function rollIndifferent(
  player: Player,
  tier: LeagueClass | undefined,
  seed: number,
  tuning: DoldrumsTuning,
): TemporaryModifier | undefined {
  if (quirkStrength(player, 'diligence')) return undefined;
  const minimum = tuning.resistance[tier ?? 'moon'];
  const composure = unit(((player.traits?.composure ?? 0) + 1) / 2);
  const resistance = minimum + (tuning.composureResistance - minimum) * composure;
  if (randomFor(seed, `${player.id}/doldrums`)() < resistance) return undefined;
  return { source: 'context', kind: 'indifferent', magnitude: 1, remainingInnings: tuning.innings };
}

export function indifferentStrength(player: Player, tuning?: DoldrumsTuning, inning = 1) {
  if (!tuning) return 0;
  const magnitude = (player.modifiers ?? [])
    .filter((m) => m.kind === 'indifferent' && inning - 1 < m.remainingInnings)
    .reduce((sum, m) => sum + Math.max(0, m.magnitude), 0);
  return (
    magnitude * (1 - tuning.composureResistance * unit(((player.traits?.composure ?? 0) + 1) / 2))
  );
}

export function slothStrength(player: Player, tuning?: DoldrumsTuning, inning = 1) {
  return tuning ? quirkStrength(player, 'sloth') + indifferentStrength(player, tuning, inning) : 0;
}

/** Only the batter-runner on a ground ball receives this adjustment. */
export function groundRunner(player: LineupPlayer): LineupPlayer {
  if (!player.groundSpeedPenalty) return player;
  return {
    ...player,
    traits: {
      ...player.traits,
      speed: Math.max(-1, (player.traits?.speed ?? 0) - player.groundSpeedPenalty),
    },
  };
}

export function clearIndifferent(state: import('#models/differentiation').SubjectForm) {
  const modifiers = state.modifiers.filter(({ kind }) => kind !== 'indifferent');
  return modifiers.length === state.modifiers.length ? state : { ...state, modifiers };
}
