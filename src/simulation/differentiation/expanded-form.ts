import type { NewQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import type { Player } from '#models/exhibition';
import type { SubjectForm, TemporaryModifier } from '#models/differentiation';
import type { ManagerQuirk } from '#models/manager-quirks';
import { interestPool } from '#data/generation/interests';
import { randomFor } from '#helpers/generation/selection';
import { quirkStrength } from './quirks.ts';

const strength = (quirks: readonly ManagerQuirk[] | undefined, key: ManagerQuirk['key']) =>
  Math.max(0, Math.min(1, quirks?.find((quirk) => quirk.key === key)?.strength ?? 0));

export function personalRecovery(
  state: SubjectForm,
  player: Player,
  roster: readonly Player[],
  seed: number,
  tuning: NewQuirkTuning,
): SubjectForm {
  const social = quirkStrength(player, 'social');
  const resilient = quirkStrength(player, 'resilient');
  if (!social && !resilient) return state;
  const others = [
    ...new Map(roster.filter(({ id }) => id !== player.id).map((p) => [p.id, p])).values(),
  ];
  const interests = new Set(player.interests ?? []);
  const affinity = others.reduce(
    (sum, other) =>
      sum +
      [...new Set(other.interests ?? [])]
        .filter((i) => interests.has(i))
        .reduce((weight, i) => {
          const rarity = interestPool.find((item) => item.id === i)?.rarity;
          const weightByRarity =
            rarity === 'veryRare' ? 4 : rarity === 'rare' ? 3 : rarity === 'common' ? 2 : 1;
          return (
            weight +
            weightByRarity / Math.max(1, others.filter((p) => p.interests?.includes(i)).length)
          );
        }, 0),
    0,
  );
  const socialChance = Math.min(
    1,
    (tuning.socialChance * social * affinity) / Math.max(1, Math.sqrt(others.length)),
  );
  const personalCold = (m: TemporaryModifier) =>
    m.kind === 'cold' && (!m.source || m.source === 'quirk');
  const cold = state.modifiers.some(personalCold);
  const clears =
    cold &&
    (randomFor(seed, player.id + '/resilient')() < tuning.resilientChance * resilient ||
      randomFor(seed, player.id + '/social-recovery')() < socialChance);
  const clearsIndifferent =
    state.modifiers.some(({ kind }) => kind === 'indifferent') &&
    randomFor(seed, player.id + '/resilient-indifferent')() < tuning.resilientChance * resilient;
  const modifiers = state.modifiers.filter(
    (m) => !(clears && personalCold(m)) && !(clearsIndifferent && m.kind === 'indifferent'),
  );
  if (
    !clears &&
    !cold &&
    !modifiers.some((m) => m.kind === 'hot') &&
    randomFor(seed, player.id + '/social-hot')() < socialChance * tuning.socialHotChance
  ) {
    return {
      ...state,
      modifiers: [
        ...modifiers,
        { source: 'quirk', kind: 'hot', magnitude: 0.09, remainingInnings: tuning.personalInnings },
      ],
    };
  }
  return clears || clearsIndifferent ? { ...state, modifiers } : state;
}

export function managerQuirkForm(
  state: SubjectForm,
  quirks: readonly ManagerQuirk[] | undefined,
  streak: { winning: boolean; games: number },
  doldrums = false,
): SubjectForm {
  const modifiers = [...state.modifiers];
  const momentum = strength(quirks, 'momentum');
  if (streak.games === 5 && momentum) {
    const effect: TemporaryModifier = {
      source: 'momentum',
      kind: streak.winning ? 'hot' : doldrums ? 'doldrums' : 'cold',
      magnitude: 0.15,
      remainingInnings: streak.winning ? 27 : 18,
    };
    modifiers.push(effect);
  }
  return { ...state, modifiers };
}

export function managerCohesionFit(
  fit: number,
  quirks: readonly ManagerQuirk[] | undefined,
  tuning: NewQuirkTuning,
) {
  const toxic = tuning.toxicCohesion * strength(quirks, 'toxic');
  const uniter = tuning.uniterCohesion * strength(quirks, 'uniter');
  return Math.max(-1, Math.min(1, fit - Math.abs(fit) * toxic + Math.abs(fit) * uniter));
}
