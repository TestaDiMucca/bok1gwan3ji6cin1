import { randomFor } from '#helpers/generation/selection';
import type { AvailablePitcher, ExhibitionTeam, LineupPlayer, Player } from '#models/exhibition';
import type {
  ManagerPersonalityPolicy,
  ManagerQuirk,
  ManagerQuirkKey,
} from '#models/league/manager';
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

/** Shrink observed season production toward the player's rating projection. */
export function managerBattingResearchAdjustment(player: LineupPlayer, team: ExhibitionTeam) {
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
      pinchRunThreshold: tuning.manager.pinchRunThreshold + passive + careful,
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
}: {
  readonly quirks: readonly ManagerQuirk[] | undefined;
  readonly poorForm: boolean;
  readonly cooldownEligible: boolean;
  readonly players: readonly Pick<Player, 'id' | 'traits'>[];
  readonly seed: number;
  readonly key?: string;
  readonly policy: ManagerPersonalityPolicy;
}): readonly { readonly playerId: string; readonly magnitude: number }[] {
  const strength = managerQuirkStrength(quirks, 'noFilter');
  if (!poorForm || !cooldownEligible || strength === 0) return [];
  if (randomFor(seed, `manager/${key}/no-filter/talk`)() >= values.pepTalkChance * strength)
    return [];
  const unique = [...new Map(players.map((player) => [player.id, player])).values()];
  const magnitude =
    Math.min(values.pepTalkMagnitude, values.pepTalkBudget / Math.max(1, unique.length)) * strength;
  return unique.map((player) => {
    const composure = Math.max(-1, Math.min(1, player.traits?.composure ?? 0));
    const positive =
      randomFor(seed, `manager/${key}/no-filter/response/${player.id}`)() <
      0.5 + composure * values.pepTalkComposure;
    return { playerId: player.id, magnitude: magnitude * (positive ? 1 : -1) };
  });
}

/** Role-relative observed outs per opportunity, with the same sample fallback as batter research. */
export function managerPitchingResearchAdjustment(
  player: AvailablePitcher,
  team: ExhibitionTeam,
): number {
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
