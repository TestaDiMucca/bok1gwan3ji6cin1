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

/** Center each role on its reference and reduce the weight of small samples. */
export function centeredPerformance(sample: PerformanceSample) {
  return (
    ((sample.production - sample.expected) * sample.opportunities) / (sample.opportunities + 40)
  );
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
  const difference = eligible ? centeredPerformance(sample) : 0;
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
  const composite = (id: string) => centeredPerformance(samples[id]);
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
  coldRecovery = 0,
): SubjectForm {
  return {
    modifiers: progressModifiers(state.modifiers, innings, leader, coldRecovery),
    cooldown: Math.max(0, state.cooldown - innings),
    appearances: state.appearances + Number(appeared),
  };
}

export function postgameQuirkForm(
  state: SubjectForm,
  player: Player,
  seed: number,
  policy: DifferentiationPolicy,
  context: {
    readonly played: boolean;
    readonly appeared: boolean;
    readonly losingRecord: boolean;
    readonly leagueClass?: 'sun' | 'earth' | 'moon';
  },
): SubjectForm {
  if (
    !context.played ||
    !context.appeared ||
    state.cooldown > 0 ||
    state.modifiers.some(({ kind }) => kind === 'hot' || kind === 'cold')
  )
    return state;

  const journeyman = quirkStrength(player, 'journeyman');
  const bornNatural = quirkStrength(player, 'bornNatural');
  const experimental = quirkStrength(player, 'experimental');
  const trigger = journeyman
    ? {
        key: 'journeyman',
        chance: policy.journeymanHotChance,
        kind: 'hot' as const,
        minimum: policy.quirkStreakInnings,
        maximum: policy.quirkStreakInnings,
        strength: journeyman,
      }
    : bornNatural && (player.traits?.composure ?? 0) < 0 && context.losingRecord
      ? {
          key: 'born-natural',
          chance: policy.bornNaturalColdChance,
          kind: 'cold' as const,
          minimum: policy.quirkStreakInnings,
          maximum: policy.quirkStreakInnings,
          strength: bornNatural,
        }
      : experimental && context.leagueClass === 'sun'
        ? {
            key: 'experimental-sun',
            chance: policy.experimentalStreakChance,
            kind: undefined,
            minimum: policy.experimentalStreakMinimumInnings,
            maximum: policy.experimentalStreakMaximumInnings,
            strength: experimental,
          }
        : undefined;
  if (!trigger) return state;

  const random = randomFor(seed, `${player.id}/${trigger.key}-streak-v1`);
  if (random() >= trigger.chance * trigger.strength) return state;
  const kind = trigger.kind ?? (random() < 0.5 ? ('hot' as const) : ('cold' as const));
  const duration = trigger.minimum + Math.floor(random() * (trigger.maximum - trigger.minimum + 1));
  const modifier: TemporaryModifier = {
    kind,
    magnitude: policy.formStrength * policy.quirkStreakMultiplier,
    remainingInnings: duration,
  };
  return {
    ...state,
    cooldown: Math.max(state.cooldown, duration + policy.cooldownInnings),
    modifiers: [...state.modifiers, modifier],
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
