import type { LineupPlayer } from '#models/exhibition';
import type { PitcherProfile } from '#models/player-profile';
import type { PlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import { projectTimeSkills } from '#server/baseball/players/time/projection';
import type { PrivateFarmPerformance } from '#server/baseball/farms/evidence/summaries';
import { projectedRoleRating } from '#server/baseball/farms/evidence/projection';
import { battingValue, defenseValue } from '#simulation/decisions/managers/manager';
import {
  canCover,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';
import { scoutingValuation } from '#data/scouting/valuation';
import { newQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import { quirkStrength } from '#simulation/differentiation/quirks';
import {
  defaultClubPolicy,
  marketPolicy,
  type MarketPolicy,
  type ClubPolicy,
} from '#data/offseason/market-policy';
import { bounded, finite, type MarketValuation, type RoleNeed } from './models.ts';

/** A front-office retention threshold, independent of in-game manager choices. */
export function shouldRenew(
  valuation: Pick<MarketValuation, 'legal' | 'fit'>,
  club: ClubPolicy = defaultClubPolicy,
  policy: MarketPolicy = marketPolicy,
) {
  const minimumFit =
    policy.renewalFitFloor +
    policy.renewalFitTurnoverRange * bounded(club.willingnessToChange) -
    policy.renewalFitContinuityDiscount * bounded(club.continuity);
  return valuation.legal && valuation.fit >= bounded(minimumFit);
}

/** One person-owned money reference across clubs; destination roles and policies are offer benefits. */
export function reservationSalary(snapshot: PlayerSnapshot, policy: MarketPolicy = marketPolicy) {
  const anchor = evaluatePlayer(
    snapshot,
    {
      role: snapshot.role === 'pitcher' ? 'bullpen' : 'bench',
      classification: 'sun',
      clubPolicy: defaultClubPolicy,
    },
    policy,
  ).salaryAnchor;
  return Math.round(anchor * (1 + (snapshot.awardEffect?.salaryShare ?? 0)));
}

/** The snapshot already contains one readiness projection. Destination class never changes ratings. */
export function evaluatePlayer(
  snapshot: PlayerSnapshot,
  need: RoleNeed,
  policy: MarketPolicy = marketPolicy,
  farmPerformance?: PrivateFarmPerformance | null,
): MarketValuation {
  const selected = roleProfile(snapshot, need);
  const strength = roleStrength(selected, need, policy);
  const marketRole = need.role === 'rotation' || need.role === 'bullpen' ? 'pitcher' : 'batter';
  const raw =
    farmPerformance?.role === marketRole
      ? projectedRoleRating(
          marketRole,
          strength.raw,
          farmPerformance.valueAboveAverage,
          farmPerformance.sample,
        )
      : strength.raw;
  const opportunity = policy.opportunity[need.role];
  const club = need.clubPolicy ?? defaultClubPolicy;
  const priority =
    need.role === 'rotation' || need.role === 'bullpen'
      ? (bounded(club.rolePriorities[need.role]) + bounded(club.pitchingPriority)) / 2
      : bounded(club.rolePriorities[need.role]);
  const rolePriority = 1 + (2 * priority - 1) * policy.rolePriorityRange;
  const ability = strength.legal
    ? ((policy.abilityUnits * (raw + 1)) / 2) * opportunity * rolePriority
    : 0;
  const historyAdjustment = strength.legal
    ? historicalAdjustment(snapshot, need, raw, ability, policy)
    : 0;
  const upsideAdjustment = ability * policy.upsideCap * upside(snapshot, policy);
  const styleAdjustment = strength.legal
    ? ability * policy.stylePreferenceRange * styleTrait(selected, need.style)
    : 0;
  const baseValue = ability + historyAdjustment + upsideAdjustment;
  const value = baseValue + styleAdjustment;
  const unattractive = Math.max(
    need.enforcer ? 0 : quirkStrength(snapshot.base, 'toxic'),
    need.enforcer ? 0 : quirkStrength(snapshot.base, 'prankster'),
  );
  const fit = strength.legal
    ? bounded((raw + 1) / 2 - unattractive * newQuirkTuning.toxicMarket)
    : 0;
  return {
    playerId: snapshot.playerId,
    teamId: snapshot.teamId,
    policyVersion: policy.version,
    legal: strength.legal,
    ability,
    historyAdjustment,
    upsideAdjustment,
    styleAdjustment,
    value,
    salaryAnchor: Math.max(
      policy.minimumSalary,
      Math.round(
        (policy.minimumSalary + baseValue * policy.salaryPerUnit) *
          (1 + (2 * bounded(club.spendingAggressiveness) - 1) * policy.spendingRange),
      ),
    ),
    opportunity,
    fit,
    seasons: termFor(snapshot, need, fit, opportunity, policy),
    evidence: snapshot.evidence,
  };
}

function roleStrength(selected: RoleProfile | undefined, need: RoleNeed, policy: MarketPolicy) {
  if (!selected) return { legal: false, raw: 0 };
  if (selected.role === 'pitcher')
    return { legal: true, raw: pitchingStrength(selected.profile, policy) };
  const batter = selected.profile;
  const position = need.position ?? (batter.position === 'P' ? 'DH' : batter.position);
  const legal = canCover(withTrainedPositions(batter), position);
  const club = need.clubPolicy ?? defaultClubPolicy;
  const hittingWeight = policy.battingAbilityShare * (0.5 + bounded(club.battingPriority));
  const defenseWeight = (1 - policy.battingAbilityShare) * (0.5 + bounded(club.defensePriority));
  const share = position === 'DH' ? 1 : hittingWeight / (hittingWeight + defenseWeight);
  return {
    legal,
    raw: bounded(share * battingValue(batter) + (1 - share) * defenseValue(batter), -1, 1),
  };
}

type RoleProfile =
  | { readonly role: 'batter'; readonly profile: LineupPlayer }
  | { readonly role: 'pitcher'; readonly profile: PitcherProfile };

function roleProfile(snapshot: PlayerSnapshot, need: RoleNeed): RoleProfile | undefined {
  const player = snapshot.projected;
  if (need.role === 'rotation' || need.role === 'bullpen') {
    const profile =
      snapshot.role === 'pitcher'
        ? (player as { pitchingProfile?: PitcherProfile }).pitchingProfile
        : player.twoWay?.role === 'pitcher'
          ? player.twoWay.pitchingProfile
          : undefined;
    return profile ? { role: 'pitcher', profile } : undefined;
  }
  const batter =
    snapshot.role === 'batter'
      ? (player as LineupPlayer)
      : player.twoWay?.role === 'batter'
        ? ({ ...player, ...player.twoWay } as LineupPlayer)
        : undefined;
  return batter ? { role: 'batter', profile: batter } : undefined;
}

function styleTrait(selected: RoleProfile | undefined, style: RoleNeed['style']) {
  if (!style || style === 'balanced') return 0;
  if (!selected) return 0;
  if (selected.role === 'batter') {
    if (style === 'contact') return bounded(selected.profile.battingProfile?.contact ?? 0, -1, 1);
    if (style === 'power') return bounded(selected.profile.battingProfile?.power ?? 0, -1, 1);
    return 0;
  }
  if (style === 'groundBall') return bounded(selected.profile.groundBallTendency ?? 0, -1, 1);
  if (style === 'strikeout') return bounded(selected.profile.whiff ?? 0, -1, 1);
  return 0;
}

export function pitchingStrength(
  profile: PitcherProfile | undefined,
  policy: MarketPolicy = marketPolicy,
) {
  const weights = policy.pitchingAbilityWeights;
  return bounded(
    weights.command * (profile?.command ?? 0) +
      weights.whiff * (profile?.whiff ?? 0) +
      weights.stamina * (profile?.stamina ?? 0),
    -1,
    1,
  );
}

function historicalAdjustment(
  snapshot: PlayerSnapshot,
  need: RoleNeed,
  raw: number,
  ability: number,
  policy: MarketPolicy,
) {
  const evidence = snapshot.evidence;
  if (
    !evidence ||
    (evidence.modelVersion !== scoutingValuation.version &&
      !(scoutingValuation.compatibleBattingPitchingVersions as readonly string[]).includes(
        evidence.modelVersion,
      ))
  )
    return 0;
  const pitcher = need.role === 'rotation' || need.role === 'bullpen';
  const war = pitcher ? evidence.valuation.pitchingWAR : evidence.valuation.battingWAR;
  const sample = pitcher ? evidence.sample.pitchingOuts : evidence.sample.plateAppearances;
  if (!finite(war) || !finite(sample) || sample <= 0) return 0;
  const reference = pitcher ? scoutingValuation.replacementIP * 3 : scoutingValuation.replacementPA;
  const expected = expectedOpportunities(need, policy);
  const replacementWAR = scoutingValuation.replacementRuns / scoutingValuation.runsPerWin;
  const observed = (war - (replacementWAR * sample) / reference) / sample;
  const abilityRate = (raw * policy.abilityWAR) / reference;
  const prior = pitcher ? policy.pitchingPriorOuts : policy.battingPriorPA;
  const confidence = (sample / (sample + prior)) * policy.classConfidence[evidence.classification];
  const primary = (observed - abilityRate) * expected * confidence * policy.unitsPerWAR;
  const fielding = pitcher ? 0 : fieldingAdjustment(evidence, need, ability, policy);
  const limit = ability * policy.historicalCap;
  return bounded(primary + fielding, -limit, limit);
}

function expectedOpportunities(need: RoleNeed, policy: MarketPolicy) {
  const expected = policy.expected;
  if (need.role === 'rotation') return expected.rotationOuts;
  if (need.role === 'bullpen') return expected.bullpenOuts;
  return need.role === 'lineup' ? expected.lineupPA : expected.benchPA;
}

function fieldingAdjustment(
  evidence: NonNullable<PlayerSnapshot['evidence']>,
  need: RoleNeed,
  ability: number,
  policy: MarketPolicy,
) {
  const { fieldingWAR: war } = evidence.valuation;
  const { fieldingOuts: outs, fieldingChances: chances, fieldingCoverage } = evidence.sample;
  if (
    need.position === 'DH' ||
    fieldingCoverage !== 'recorded' ||
    !finite(war) ||
    !finite(outs) ||
    !finite(chances) ||
    outs <= 0 ||
    chances <= 0
  )
    return 0;
  const expected =
    need.role === 'lineup' ? policy.expected.lineupFieldingOuts : policy.expected.benchFieldingOuts;
  const adjustment =
    (((war / outs) * expected * chances) / (chances + policy.fieldingPriorChances)) *
    policy.unitsPerWAR *
    policy.classConfidence[evidence.classification];
  return bounded(adjustment, -ability * policy.fieldingCap, ability * policy.fieldingCap);
}

function upside(snapshot: PlayerSnapshot, policy: MarketPolicy) {
  const scouting = snapshot.evidence
    ? bounded(snapshot.evidence.valuation.potential / 100)
    : policy.neutralScoutingPotential;
  const state = snapshot.readiness;
  const headroom = state
    ? bounded((policy.nativeCeiling * state.potential - state.readiness) / policy.readinessSpan)
    : 0;
  const recovery = state ? bounded((state.peak - state.readiness) / policy.readinessSpan) : 0;
  return bounded(
    scouting * policy.upsideWeights.scouting +
      headroom * policy.upsideWeights.headroom +
      recovery * policy.upsideWeights.recovery,
  );
}

function termFor(
  snapshot: PlayerSnapshot,
  need: RoleNeed,
  fit: number,
  opportunity: number,
  policy: MarketPolicy,
) {
  const affinity = snapshot.affinity.value.hometown ? 1 : bounded(snapshot.affinity.value.scene);
  const weights = policy.termWeights;
  const compatibility =
    weights.fit * fit +
    weights.need * bounded(need.need ?? 0.5) +
    weights.affinity * affinity +
    weights.opportunity * opportunity;
  const preferred = 1 + Math.round((policy.maximumTerm - 1) * bounded(compatibility));
  if (!snapshot.timeOverrides || snapshot.base.age == null) return preferred;
  const current = roleStrength(roleProfile(snapshot, need), need, policy);
  const availability = 1 - 0.5 * (snapshot.timeBurden ?? 0);
  // Shorten new offers when projected role value falls. Strong club fit can retain one extra year.
  const floor = (current.raw + 1) * 0.8;
  for (let year = 1; year < preferred; year++) {
    const projected = projectTimeSkills(
      { ...snapshot.base, age: snapshot.base.age + year },
      snapshot.readiness?.readiness ?? 0,
      snapshot.timeOverrides,
    );
    const future = roleStrength(roleProfile({ ...snapshot, projected }, need), need, policy);
    if (!future.legal || (future.raw + 1) * availability < floor)
      return Math.min(preferred, year + (fit > 0.8 && opportunity > 0.8 ? 1 : 0));
  }
  return preferred;
}
