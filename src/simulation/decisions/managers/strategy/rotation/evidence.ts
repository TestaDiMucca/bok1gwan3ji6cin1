import type { PitchingAppearance } from '#models/game-result';
import type { GamePitcher } from '#models/exhibition';
import type {
  PitchingEvidence,
  PitchingStart,
  RotationStrategyTuning,
  FrozenManagerStrategy,
} from '#models/league/manager-strategy';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';

export function pitcherProjection(pitcher: GamePitcher, tuning: RotationStrategyTuning) {
  const profile = pitcher.pitchingProfile;
  return (
    tuning.baselineOutRate +
    tuning.commandWeight * boundedRating(profile?.command) +
    tuning.whiffWeight * boundedRating(profile?.whiff) +
    tuning.staminaWeight * boundedRating(profile?.stamina)
  );
}
export function observePitchers(
  before: Readonly<Record<string, PitchingEvidence>>,
  appearances: readonly PitchingAppearance[],
  maximumStarts: number,
) {
  const evidence = { ...before };
  for (const line of appearances) {
    if (
      !line.pitches ||
      !Number.isFinite(line.details?.battersFaced) ||
      !Number.isFinite(line.details?.homeRunsAllowed)
    )
      continue;
    const previous = evidence[line.playerId] ?? {
      starts: 0,
      batters: 0,
      outs: 0,
      runs: 0,
      walks: 0,
      strikeouts: 0,
      homeRuns: 0,
      pitches: 0,
    };
    const outing = {
      batters: line.details.battersFaced,
      outs: line.outs,
      runs: line.runs,
      walks: line.walks,
      strikeouts: line.strikeouts,
      homeRuns: line.details.homeRunsAllowed,
      pitches: line.pitches,
    };
    const recent = line.started
      ? [outing, ...(previous.recent ?? [])].slice(0, maximumStarts)
      : previous.recent;
    evidence[line.playerId] = {
      recent,
      starts: previous.starts + Number(line.started),
      batters: previous.batters + line.details.battersFaced,
      outs: previous.outs + line.outs,
      runs: previous.runs + line.runs,
      walks: previous.walks + line.walks,
      strikeouts: previous.strikeouts + line.strikeouts,
      homeRuns: previous.homeRuns + line.details.homeRunsAllowed,
      pitches: previous.pitches + line.pitches,
    };
  }
  return evidence;
}

/**
 * Extracts the most recent pitching appearances from the given sample.
 */
export function pitcherValue(
  id: string,
  strategy: FrozenManagerStrategy,
  evidence = strategy.plan.pitchingEvidence ?? {},
) {
  const prior =
      strategy.pitcherQuality?.[id] ?? strategy.policy.tuning.rotation?.baselineOutRate ?? 0.68,
    tuning = strategy.policy.tuning.rotation;
  const sample = evidence[id];
  if (!tuning || !sample || !sample.batters) return prior;

  const season = observedValue(sample, tuning);
  const center =
    prior +
    ((season - prior) * tuning.seasonWeight * sample.batters) /
      (sample.batters + tuning.priorOpportunities);
  const recent = recentSample(sample);
  const observed = observedValue(recent, tuning);

  const weight =
    (tuning.observationWeight * recent.batters) / (recent.batters + tuning.priorOpportunities);

  return center + (observed - center) * weight;
}

export function rotationPatience(strategy: FrozenManagerStrategy) {
  const tuning = strategy.policy.tuning.rotation!;
  const manager = strategy.policy.tuning;
  const pa = strategy.policy.minimumPA;
  const passive = Math.max(0, (pa - manager.normalPA) / (manager.passivePA - manager.normalPA));
  const short = Math.max(0, (manager.normalPA - pa) / (manager.normalPA - manager.shortLeashPA));
  const choose = (normal: number, patient: number, quick: number) =>
    Math.round(normal + passive * (patient - normal) - short * (normal - quick));
  return {
    starts: choose(tuning.normalStarts, tuning.passiveStarts, tuning.shortLeashStarts),
    batters: choose(tuning.normalBF, tuning.passiveBF, tuning.shortLeashBF),
    cooldown: choose(tuning.normalCooldown, tuning.passiveCooldown, tuning.shortLeashCooldown),
  };
}
export function supportedPitcher(
  id: string,
  strategy: FrozenManagerStrategy,
  evidence = strategy.plan.pitchingEvidence ?? {},
) {
  const sample = evidence[id] && recentSample(evidence[id]),
    patience = rotationPatience(strategy);
  return Boolean(sample && sample.starts >= patience.starts && sample.batters >= patience.batters);
}

/**
 * Higher strikeout rates and lower walk and home run rates contribute to a higher observed value.
 * Runs allowed negatively impact the observed value.
 */
function observedValue(sample: PitchingStart, tuning: RotationStrategyTuning) {
  return (
    sample.outs / sample.batters +
    (tuning.opportunityWeight *
      (sample.strikeouts - sample.walks - tuning.homeRunWeight * sample.homeRuns)) /
      sample.batters -
    (tuning.runWeight * sample.runs) / sample.batters
  );
}

/**
 * Determines the most recent pitching sample from the given evidence.
 */
function recentSample(sample: PitchingEvidence): PitchingEvidence {
  if (!sample.recent?.length) return sample;
  const recent = sample.recent;

  return recent.reduce<PitchingEvidence>(
    (sum, game) => ({
      starts: sum.starts + 1,
      batters: sum.batters + game.batters,
      outs: sum.outs + game.outs,
      runs: sum.runs + game.runs,
      walks: sum.walks + game.walks,
      strikeouts: sum.strikeouts + game.strikeouts,
      homeRuns: sum.homeRuns + game.homeRuns,
      pitches: sum.pitches + game.pitches,
    }),
    { starts: 0, batters: 0, outs: 0, runs: 0, walks: 0, strikeouts: 0, homeRuns: 0, pitches: 0 },
  );
}
