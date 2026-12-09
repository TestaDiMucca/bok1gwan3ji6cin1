import { randomFor } from '#helpers/generation/selection';
import type { DifferentiationPolicy } from '#models/differentiation';
import type { SubjectForm, TemporaryModifier } from '#models/differentiation';
import type { Player } from '#models/exhibition';
import { quirkStrength } from './quirks.ts';
import { progressModifiers } from './runtime.ts';

export interface PerformanceSample {
  readonly role?: 'batter' | 'pitcher';
  readonly opportunities: number;
  readonly production: number;
  readonly expected: number;
}

export function pregameForm(
  seed: number,
  key: string,
  previous: SubjectForm | undefined,
  sample: PerformanceSample | undefined,
  player: Player | undefined,
  policy: DifferentiationPolicy,
): SubjectForm {
  const state = previous ?? { modifiers: [], cooldown: 0, appearances: 0 };
  if (state.cooldown > 0 || state.modifiers.some(({ kind }) => kind !== 'aggressive')) return state;
  const eligible = sample && sample.opportunities >= policy.minimumOpportunities;
  const difference = eligible
    ? ((sample.production - sample.expected) * sample.opportunities) / (sample.opportunities + 40)
    : 0;
  const streaky = player ? quirkStrength(player, 'streaky') : 0;
  const random = randomFor(seed, `${key}/form-v1`);
  const chance =
    (policy.formChance + Math.min(policy.reactiveChance, Math.abs(difference) * 0.12)) *
    (1 + streaky);
  // Unobserved players cannot enter a reactive player streak.
  if ((player && !eligible) || random() >= chance) return state;
  const kind = random() < 0.5 + Math.max(-0.12, Math.min(0.12, difference)) ? 'cold' : 'hot';
  const duration =
    policy.minimumDuration +
    Math.floor(random() * (1 + (policy.maximumDuration - policy.minimumDuration) / 9)) * 9;
  return {
    ...state,
    cooldown: duration + policy.cooldownInnings,
    modifiers: [
      ...state.modifiers.filter(({ kind }) => kind === 'aggressive'),
      { kind, magnitude: policy.formStrength * (1 + streaky * 0.5), remainingInnings: duration },
    ],
  };
}

export function jealousyModifiers(
  players: readonly Player[],
  samples: Readonly<Record<string, PerformanceSample>>,
  policy: DifferentiationPolicy,
): Readonly<Record<string, TemporaryModifier>> {
  const group = players.filter(
    (player) => (samples[player.id]?.opportunities ?? 0) >= policy.minimumOpportunities,
  );
  if (group.length < policy.minimumComparisonGroup) return {};
  const composite = (id: string) =>
    ((samples[id].production - samples[id].expected) * samples[id].opportunities) /
    (samples[id].opportunities + 40);
  group.sort(
    (left, right) => composite(right.id) - composite(left.id) || left.id.localeCompare(right.id),
  );
  const best = new Set(group.slice(0, Math.ceil(group.length * 0.1)).map(({ id }) => id));
  return Object.fromEntries(
    group
      .filter((player) => !best.has(player.id) && quirkStrength(player, 'jealousy') > 0)
      .map((player) => [
        player.id,
        {
          kind: 'aggressive',
          magnitude: 0.12 * quirkStrength(player, 'jealousy'),
          remainingInnings: quirkStrength(player, 'jealousy') >= 0.5 ? 5 : 4,
        },
      ]),
  );
}

export function postgameForm(
  state: SubjectForm,
  innings: number,
  appeared: boolean,
  leader = 0,
): SubjectForm {
  return {
    modifiers: progressModifiers(state.modifiers, innings, leader),
    cooldown: Math.max(0, state.cooldown - innings),
    appearances: state.appearances + Number(appeared),
  };
}

export function workloadInjury(
  seed: number,
  player: Player,
  pitches: number,
  consecutiveStarts: number,
  alreadyInjured: boolean,
  policy: DifferentiationPolicy,
) {
  if (alreadyInjured) return undefined;
  const load = Math.max(
    pitches / policy.workloadPitchThreshold,
    consecutiveStarts / policy.workloadStartThreshold,
  );
  if (load < 1) return undefined;
  const random = randomFor(seed, `${player.id}/workload-injury-v1`);
  const chance = Math.min(
    0.025,
    policy.workloadInjuryChance * load * (1 - 0.3 * quirkStrength(player, 'workhorse')),
  );
  if (random() >= chance) return undefined;
  const [low, high] = policy.injuryGames;
  return low + Math.floor(random() * (high - low + 1));
}
