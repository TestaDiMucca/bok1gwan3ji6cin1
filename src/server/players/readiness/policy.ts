import type { LeagueClass } from '#models/league/classification';
import type { PlayerTraits } from '#models/player-profile';
import type { Player } from '#models/exhibition';
import type { NewQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import { coachRecoveryPolicy } from '#data/coaching/policy';

export type CompetitionClass = LeagueClass | 'scrub';
export interface ReadinessState {
  readonly potential: number;
  readonly readiness: number;
  readonly peak: number;
  readonly policyVersion: 1;
  readonly revision: number;
}
export const readinessPolicy = {
  version: 1,
  minimum: -0.5,
  maximum: 0.25,
  ceiling: 0.25,
  targetPotential: 0.5,
  positiveRate: 0.04,
  downwardRate: 0.01,
  recovery: 2,
  reference: { sun: 0, earth: -0.2, moon: -0.4, scrub: -0.5 },
  coaching: { sun: 1, earth: 0.75, moon: 0.5, scrub: 0.25 },
} as const;

const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(high, Number.isFinite(value) ? value : 0));

export function advanceReadiness(
  state: ReadinessState,
  exposure: number,
  competition: CompetitionClass,
  traits: Pick<PlayerTraits, 'reads' | 'composure'>,
  policy: typeof readinessPolicy = readinessPolicy,
  diligence = 0,
  expanded?: NewQuirkTuning,
  coachStrength = 0,
): ReadinessState {
  const potential = clamp(state.potential, 0, 1);
  const ceiling = policy.ceiling * potential;
  const readiness = clamp(state.readiness, policy.minimum, ceiling);
  const peak = clamp(Math.max(state.peak, readiness), policy.minimum, ceiling);
  const target = Math.min(
    ceiling,
    policy.reference[competition] + policy.targetPotential * potential ** 2,
  );
  const a = (clamp(traits.reads ?? 0, -1, 1) + 1) / 2;
  const b = (clamp(traits.composure ?? 0, -1, 1) + 1) / 2;
  const positive = target > readiness;
  const recovering = positive && readiness < peak;
  const rate = positive
    ? policy.positiveRate *
      policy.coaching[competition] *
      (0.5 + 0.5 * a + 0.5 * b) *
      (recovering ? policy.recovery : 1)
    : policy.downwardRate * (1.5 - 0.5 * a - 0.5 * b);
  const adjustment = expanded
    ? positive
      ? 1 + diligence * expanded.diligenceRate
      : 1 / (1 + diligence * expanded.diligenceRate)
    : 1;
  // A specialist adds up to 15% to positive recovery without changing its bounds.
  const coaching = positive
    ? 1 + coachRecoveryPolicy.readinessShare * clamp(coachStrength, 0, 1)
    : 1;
  const next =
    readiness +
    (target - readiness) * clamp(rate * adjustment * coaching * clamp(exposure, 0, 1), 0, 1);
  const value = recovering ? Math.min(next, peak, target) : next;
  return { ...state, potential, readiness: value, peak: Math.max(peak, value) };
}

/** Copy only ordinary skills. Saved world-relative ratings remain unchanged. */
export function projectGameSkills<T extends Player>(base: T, readiness: number): T {
  const modifier = clamp(readiness, readinessPolicy.minimum, readinessPolicy.maximum);
  const project = (profile: object | undefined, keys: readonly string[]) => {
    if (!profile) return undefined;
    const result = { ...profile } as Record<string, unknown>;
    for (const key of keys) result[key] = clamp(Number(result[key] ?? 0) + modifier, -1, 1);
    return result;
  };
  const skills = base as T & { battingProfile?: object; pitchingProfile?: object };
  const batting = ['contact', 'zoneCoverage', 'power'];
  const pitching = ['command', 'whiff', 'stamina'];
  return {
    ...base,
    battingProfile: project(skills.battingProfile ?? {}, batting),
    ...(skills.pitchingProfile && { pitchingProfile: project(skills.pitchingProfile, pitching) }),
    fieldingProfile: project(base.fieldingProfile ?? {}, ['handling', 'arm', 'exchange']),
    ...(base.twoWay && {
      twoWay: {
        ...base.twoWay,
        ...(base.twoWay.role === 'batter'
          ? { battingProfile: project(base.twoWay.battingProfile, batting) }
          : { pitchingProfile: project(base.twoWay.pitchingProfile, pitching) }),
      },
    }),
  } as T;
}
