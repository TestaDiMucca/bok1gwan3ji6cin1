import type { SubjectForm, TemporaryModifier } from '#models/differentiation';
import type { ManagerTraits } from '#models/league/manager';
import type { ManagerFormTuning } from '#models/league/manager-strategy';
import type { LeagueClass } from '#models/league/classification';
import { randomFor } from '#helpers/generation/selection';

const unit = (trait: number) => Math.max(0, Math.min(1, (trait + 1) / 2));

function duration(seed: number, key: string, tuning: ManagerFormTuning) {
  const [min, max] = tuning.innings;
  return min + 9 * Math.floor(randomFor(seed, key + '/duration')() * ((max - min) / 9 + 1));
}

function replaceForm(state: SubjectForm, modifier: TemporaryModifier): SubjectForm {
  return {
    ...state,
    modifiers: [
      ...state.modifiers.filter(({ kind }) => kind !== 'hot' && kind !== 'cold'),
      modifier,
    ],
  };
}

export function managerStreakForm(
  state: SubjectForm,
  traits: ManagerTraits,
  streak: { winning: boolean; games: number },
  tier: LeagueClass | undefined,
  seed: number,
  key: string,
  tuning: ManagerFormTuning,
): SubjectForm {
  if (streak.games !== tuning.streak) return state;
  const strength = streak.winning
    ? (unit(traits.tactics) + unit(traits.leadership)) / 2
    : 1 - (unit(traits.staffManagement) + unit(traits.adaptability)) / 2;
  const chance =
    tuning.streakChance *
    strength *
    (tier === 'earth' || tier === 'moon' ? tuning.lowerTierMultiplier : 1);
  if (randomFor(seed, key + '/roll')() >= Math.min(1, chance)) return state;
  return replaceForm(state, {
    source: 'manager',
    kind: streak.winning ? 'hot' : 'cold',
    magnitude: tuning.magnitude,
    remainingInnings: duration(seed, key, tuning),
  });
}

export function evaluateTeamCold(
  state: SubjectForm,
  traits: ManagerTraits,
  seed: number,
  key: string,
  tuning: ManagerFormTuning,
): SubjectForm {
  if (
    !state.modifiers.some(({ kind }) => kind === 'cold') ||
    randomFor(seed, key + '/evaluation')() >= unit(traits.evaluation) * tuning.evaluationChance
  )
    return state;
  return {
    ...state,
    modifiers: state.modifiers.map((m) =>
      m.kind !== 'cold' ? m : { ...m, remainingInnings: m.remainingInnings / 2 },
    ),
  };
}

export function callupHotForm(
  traits: ManagerTraits,
  reads: number,
  seed: number,
  key: string,
  tuning: ManagerFormTuning,
): TemporaryModifier | undefined {
  const chance = ((unit(traits.leadership) + unit(reads)) / 2) * tuning.callupChance;
  if (randomFor(seed, key + '/roll')() >= chance) return undefined;
  return {
    source: 'manager',
    kind: 'hot',
    magnitude: tuning.callupMagnitude,
    remainingInnings: duration(seed, key, tuning),
  };
}
