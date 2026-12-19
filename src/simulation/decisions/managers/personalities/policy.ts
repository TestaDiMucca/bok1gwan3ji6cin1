import { randomFor } from '#helpers/generation/selection';
import type { AvailablePitcher, ExhibitionTeam, LineupPlayer, Player } from '#models/exhibition';
import type { ManagerPersonalityPolicy } from '#models/league/manager';
import type { ManagerQuirk, ManagerQuirkKey } from '#models/manager-quirks';
import type { ManagerGameEffects } from '#models/league/manager-strategy';
import type { LineupPolicy } from '#simulation/models/lineup-policy';
import type { StaffTuning } from '#simulation/models/manager-policy';

export function managerQuirkStrength(
  quirks: readonly ManagerQuirk[] | undefined,
  key: ManagerQuirkKey,
) {
  const strength = quirks?.find((quirk) => quirk.key === key)?.strength ?? 0;
  return Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 0;
}

export function managerStealAdjustment(
  quirks: readonly ManagerQuirk[] | undefined,
  values?: ManagerPersonalityPolicy,
) {
  if (!values) return 0;
  return (
    values.stealIntent *
    (managerQuirkStrength(quirks, 'risky') - managerQuirkStrength(quirks, 'careful'))
  );
}

export function managerBuntAttemptMultiplier(
  team: Pick<ExhibitionTeam, 'managerAbsent' | 'managerQuirks' | 'managerQuirkTuning'>,
) {
  return smallBallerAttemptMultiplier(team, 'buntAttemptMultiplier');
}

export function managerStealAttemptMultiplier(
  team: Pick<ExhibitionTeam, 'managerAbsent' | 'managerQuirks' | 'managerQuirkTuning'>,
) {
  return smallBallerAttemptMultiplier(team, 'stealAttemptMultiplier');
}

export function managerTinkerPinchHitChance(
  team: Pick<ExhibitionTeam, 'managerAbsent' | 'managerQuirks' | 'managerQuirkTuning'>,
  availableBench: number,
  designatedHitter: boolean,
): number | undefined {
  const tuning = team.managerQuirkTuning?.tinker;
  if (
    team.managerAbsent ||
    !managerQuirkStrength(team.managerQuirks, 'tinker') ||
    !validTinkerTuning(tuning)
  )
    return undefined;
  const benchFill = Math.min(1, Math.max(0, (availableBench - 1) / 4));
  const benchMultiplier = 1 + tuning.fullBenchBonus * benchFill;
  return Math.min(
    1,
    tuning.basePinchHitChance *
      tuning.pinchHitChanceMultiplier *
      benchMultiplier *
      (designatedHitter ? 1 : tuning.noDhMultiplier),
  );
}

function validTinkerTuning(
  tuning: NonNullable<ExhibitionTeam['managerQuirkTuning']>['tinker'],
): tuning is NonNullable<NonNullable<ExhibitionTeam['managerQuirkTuning']>['tinker']> {
  return Boolean(
    tuning &&
    Number.isFinite(tuning.basePinchHitChance) &&
    tuning.basePinchHitChance >= 0 &&
    tuning.basePinchHitChance <= 1 &&
    Number.isFinite(tuning.pinchHitChanceMultiplier) &&
    tuning.pinchHitChanceMultiplier >= 0 &&
    Number.isFinite(tuning.fullBenchBonus) &&
    tuning.fullBenchBonus >= 0 &&
    Number.isFinite(tuning.noDhMultiplier) &&
    tuning.noDhMultiplier >= 0 &&
    tuning.noDhMultiplier <= 1,
  );
}

function smallBallerAttemptMultiplier(
  team: Pick<ExhibitionTeam, 'managerAbsent' | 'managerQuirks' | 'managerQuirkTuning'>,
  attempt: 'buntAttemptMultiplier' | 'stealAttemptMultiplier',
) {
  const maximum = team.managerQuirkTuning?.smallBaller?.[attempt];
  if (team.managerAbsent || maximum === undefined || !Number.isFinite(maximum)) return 1;
  return 1 + Math.max(0, maximum - 1) * managerQuirkStrength(team.managerQuirks, 'smallBaller');
}

/** Shrink observed season production toward the player's rating projection. */
export function managerBattingResearchAdjustment(player: LineupPlayer, team: ExhibitionTeam) {
  if (team.managerAbsent) return 0;
  const policy = team.managerPersonalityPolicy;
  const sample = team.managerResearch?.[player.id];
  const strength = managerQuirkStrength(team.managerQuirks, 'wellResearched');
  if (!policy || !sample || !strength || sample.plateAppearances < policy.minimumResearchPA)
    return 0;
  if (
    !Number.isFinite(sample.plateAppearances) ||
    !Number.isFinite(sample.onBase) ||
    !Number.isFinite(sample.slugging)
  )
    return 0;
  const difference = sample.onBase + sample.slugging - projectedOps(player);
  const shrinkage = sample.plateAppearances / (sample.plateAppearances + policy.minimumResearchPA);
  return Math.max(
    -0.1,
    Math.min(0.1, difference * shrinkage * strength * policy.researchedSeasonWeight),
  );
}

function projectedOps(player: LineupPlayer) {
  return (
    0.72 +
    (player.battingProfile?.contact ?? 0) * 0.076 +
    (player.traits?.reads ?? 0) * 0.016 +
    (player.battingProfile?.power ?? 0) * 0.075
  );
}

export function managerStaffTuning(
  tuning: StaffTuning,
  quirks: readonly ManagerQuirk[] | undefined,
  values?: ManagerPersonalityPolicy,
  effects?: ManagerGameEffects,
  carefulReliefPriority = false,
): StaffTuning {
  const adjusted = managerQuirkStaffTuning(tuning, quirks, values, carefulReliefPriority);
  return effects ? managerGameStaffTuning(adjusted, effects) : adjusted;
}

function managerQuirkStaffTuning(
  tuning: StaffTuning,
  quirks: readonly ManagerQuirk[] | undefined,
  values?: ManagerPersonalityPolicy,
  carefulReliefPriority = false,
): StaffTuning {
  if (!values || !quirks?.length) return tuning;
  const passive = managerQuirkStrength(quirks, 'passive') * values.passiveThreshold;
  const short = managerQuirkStrength(quirks, 'shortLeash');
  const careful = managerQuirkStrength(quirks, 'careful') * values.benchConservation;
  const risky = managerQuirkStrength(quirks, 'risky');
  return {
    ...tuning,
    manager: {
      ...tuning.manager,
      fatigue: tuning.manager.fatigue * (1 + short * values.shortLeashWeight),
      command: tuning.manager.command * (1 + short * values.shortLeashWeight),
      hookThreshold: Math.max(
        0,
        tuning.manager.hookThreshold + passive - short * values.shortLeashThreshold,
      ),
      pinchHitThreshold: tuning.manager.pinchHitThreshold + passive + careful,
      pinchRunThreshold:
        tuning.manager.pinchRunThreshold + passive + (carefulReliefPriority ? 0 : careful),
      defenseThreshold: tuning.manager.defenseThreshold + passive + careful,
      benchDepth: tuning.manager.benchDepth + careful,
    },
    ...(tuning.substitutions && {
      substitutions: {
        ...tuning.substitutions,
        ...(tuning.substitutions.nonDh && {
          nonDh: {
            ...tuning.substitutions.nonDh,
            reliefPinchHitFromEnd: Math.max(
              0,
              tuning.substitutions.nonDh.reliefPinchHitFromEnd - risky,
            ),
          },
        }),
      },
    }),
  };
}

function managerGameStaffTuning(tuning: StaffTuning, effects: ManagerGameEffects): StaffTuning {
  const tactics = effects.tactics;
  const staffManagement = effects.staffManagement;
  const tacticalThreshold = (threshold: number) =>
    tactics === 0 ? threshold : Math.max(0, threshold * (1 - tactics));
  return {
    ...tuning,
    manager: {
      ...tuning.manager,
      preservation: tuning.manager.preservation * (1 + staffManagement),
      hookThreshold: tacticalThreshold(tuning.manager.hookThreshold),
      pinchHitThreshold: tacticalThreshold(tuning.manager.pinchHitThreshold),
      pinchRunThreshold: tacticalThreshold(tuning.manager.pinchRunThreshold),
      defenseThreshold: tacticalThreshold(tuning.manager.defenseThreshold),
      benchDepth: tuning.manager.benchDepth + staffManagement,
    },
  };
}

export function managerLineupPolicy(
  policy: LineupPolicy,
  quirks: readonly ManagerQuirk[] | undefined,
  values?: ManagerPersonalityPolicy,
): LineupPolicy {
  if (!values || !quirks?.length) return policy;
  const passive = managerQuirkStrength(quirks, 'passive');
  const researched = managerQuirkStrength(quirks, 'wellResearched');
  return {
    ...policy,
    changeThreshold: policy.changeThreshold * (1 + passive),
    orderThreshold: policy.orderThreshold * (1 + passive),
    minimumSeasonPA: Math.max(
      policy.minimumSeasonPA,
      researched > 0 ? values.minimumResearchPA : 0,
    ),
    maximumSeasonWeight: Math.min(
      1,
      policy.maximumSeasonWeight + researched * values.researchedSeasonWeight,
    ),
    ...(policy.regulars && {
      regulars: {
        ...policy.regulars,
        performanceThreshold: policy.regulars.performanceThreshold * (1 + passive),
      },
    }),
  };
}

/** One keyed team talk, then independently keyed responses; the caller owns the durable cooldown. */
export function managerPepTalk({
  quirks,
  poorForm,
  cooldownEligible,
  players,
  seed,
  key = '',
  policy: values,
  leadership: managerLeadership = 0,
  leadershipResponse = 0,
  maximumLeadershipResponseBias = 0.5,
}: {
  readonly quirks: readonly ManagerQuirk[] | undefined;
  readonly poorForm: boolean;
  readonly cooldownEligible: boolean;
  readonly players: readonly Pick<Player, 'id' | 'traits'>[];
  readonly seed: number;
  readonly key?: string;
  readonly policy: ManagerPersonalityPolicy;
  readonly leadership?: number;
  readonly leadershipResponse?: number;
  readonly maximumLeadershipResponseBias?: number;
}): readonly { readonly playerId: string; readonly magnitude: number }[] {
  const strength = Math.max(
    managerQuirkStrength(quirks, 'noFilter'),
    Math.max(0, Math.min(1, managerLeadership)),
  );
  if (!poorForm || !cooldownEligible || strength === 0) return [];
  if (randomFor(seed, `manager/${key}/no-filter/talk`)() >= values.pepTalkChance * strength)
    return [];
  const unique = [...new Map(players.map((player) => [player.id, player])).values()];
  const magnitude =
    Math.min(values.pepTalkMagnitude, values.pepTalkBudget / Math.max(1, unique.length)) * strength;
  return unique.map((player) => {
    const composure = Math.max(-1, Math.min(1, player.traits?.composure ?? 0));
    const responseLimit = Math.max(0, Math.min(0.5, maximumLeadershipResponseBias));
    const responseBias = Math.max(
      -responseLimit,
      Math.min(responseLimit, composure * values.pepTalkComposure + leadershipResponse),
    );
    const positive =
      randomFor(seed, `manager/${key}/no-filter/response/${player.id}`)() < 0.5 + responseBias;
    return { playerId: player.id, magnitude: magnitude * (positive ? 1 : -1) };
  });
}

/** Role-relative observed outs per opportunity, with the same sample fallback as batter research. */
export function managerPitchingResearchAdjustment(
  player: AvailablePitcher,
  team: ExhibitionTeam,
): number {
  if (team.managerAbsent) return 0;
  const policy = team.managerPersonalityPolicy;
  const sample = team.managerPitchingResearch?.[player.id];
  const strength = managerQuirkStrength(team.managerQuirks, 'wellResearched');
  if (!policy || !sample || !strength || sample.opportunities < policy.minimumResearchPA) return 0;
  if (
    !Number.isFinite(sample.opportunities) ||
    !Number.isFinite(sample.production) ||
    !Number.isFinite(sample.expected)
  )
    return 0;
  const expected =
    sample.expected +
    (player.pitchingProfile?.whiff ?? 0) * 0.03 +
    (player.pitchingProfile?.command ?? 0) * 0.02;
  const weight = sample.opportunities / (sample.opportunities + policy.minimumResearchPA);
  return Math.max(
    -0.1,
    Math.min(
      0.1,
      (sample.production - expected) * weight * strength * policy.researchedSeasonWeight,
    ),
  );
}
