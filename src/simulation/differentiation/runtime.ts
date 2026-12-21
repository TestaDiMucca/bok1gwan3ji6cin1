import type { DifferentiationPolicy } from '#models/differentiation';
import type { TemporaryModifier } from '#models/differentiation';
import type { ExhibitionTeam, GamePitcher, LineupPlayer, Player } from '#models/exhibition';
import type { BatterTuning, PitchingTuning } from '#simulation/models/tuning';
import { slothStrength } from './doldrums.ts';
import { quirkStrength } from './quirks.ts';
import { cohesionRecoveryLimit } from '#data/cohesion/policy';

const bound = (value: number) => Math.max(-1, Math.min(1, value));
const budget = (value: number, policy: DifferentiationPolicy) =>
  Math.max(-policy.maximumDecisionEffect, Math.min(policy.maximumDecisionEffect, value));

function formPolicy(player: Player, team: ExhibitionTeam, policy: DifferentiationPolicy) {
  const maximum = Math.max(
    policy.maximumDecisionEffect,
    ...[...(player.modifiers ?? []), ...(team.modifiers ?? [])]
      .filter((m) => m.source === 'manager')
      .map((m) => m.magnitude),
  );
  return maximum === policy.maximumDecisionEffect
    ? policy
    : { ...policy, maximumDecisionEffect: maximum };
}

export function modifierEffect(
  player: Player,
  team: ExhibitionTeam,
  inning: number,
  policy: DifferentiationPolicy,
) {
  const active = [...(player.modifiers ?? []), ...(team.modifiers ?? [])].filter(
    ({ remainingInnings }) => inning - 1 < remainingInnings,
  );
  const pepTalk =
    player.pepTalk && inning - 1 < player.pepTalk.remainingInnings ? player.pepTalk.magnitude : 0;
  const inconsistent = policy.newQuirks
    ? quirkStrength(player, 'inconsistent') * (policy.newQuirks.inconsistentMultiplier - 1)
    : 0;
  const personal = new Set(player.modifiers ?? []);
  const form = active.reduce(
    (sum, effect) =>
      sum +
      (effect.kind === 'hot' ? effect.magnitude : effect.kind === 'cold' ? -effect.magnitude : 0) *
        (personal.has(effect) && (!effect.source || effect.source === 'quirk')
          ? 1 + inconsistent
          : 1),
    pepTalk,
  );
  const composure = player.traits?.composure ?? 0;
  return {
    form: budget(
      form < 0 ? form * (1 - Math.max(0, composure) * 0.4) : form,
      formPolicy(player, team, policy),
    ),
    awareness: budget(
      active
        .filter(({ kind }) => kind === 'awareness')
        .reduce((sum, effect) => sum + effect.magnitude, 0),
      policy,
    ),
    aggressive: budget(
      active
        .filter(({ kind }) => kind === 'aggressive')
        .reduce((sum, effect) => sum + effect.magnitude, 0),
      policy,
    ),
  };
}

function openingEffect(player: Player, policy: DifferentiationPolicy) {
  if ((player.seasonAppearances ?? Infinity) >= policy.openingAppearances) return 0;
  return 0.08 * (quirkStrength(player, 'hotStarter') - quirkStrength(player, 'lateStarter'));
}

export function runtimeBatter(
  player: LineupPlayer,
  team: ExhibitionTeam,
  inning: number,
  risp: boolean,
  policy: DifferentiationPolicy,
): LineupPlayer {
  policy = formPolicy(player, team, policy);
  const { form, aggressive, awareness } = modifierEffect(player, team, inning, policy);
  const exertion = policy.newQuirks
    ? quirkStrength(player, 'overexertion') * policy.newQuirks.overexertionBoost
    : 0;
  const clutch = risp
    ? 0.07 * (quirkStrength(player, 'clutch') - quirkStrength(player, 'choker'))
    : 0;
  const effect = budget(form + openingEffect(player, policy) + clutch + exertion, policy);
  const production = player.recentProduction ?? 0;
  const risk =
    (production > 0.08
      ? quirkStrength(player, 'arrogant')
      : production < -0.08
        ? quirkStrength(player, 'desperate')
        : 0) * 0.14;
  return {
    ...player,
    traits: {
      ...player.traits,
      reads: bound((player.traits?.reads ?? 0) + awareness),
      riskAppetite: bound((player.traits?.riskAppetite ?? 0) + risk + aggressive),
    },
    battingProfile: {
      ...player.battingProfile,
      contact: bound(
        (player.battingProfile?.contact ?? 0) +
          budget(
            effect -
              aggressive * 0.3 +
              0.03 * quirkStrength(player, 'finesse') -
              slothStrength(player, policy.doldrums, inning) * (policy.doldrums?.contact ?? 0),
            policy,
          ),
      ),
      power: bound(
        (player.battingProfile?.power ?? 0) +
          budget(effect + aggressive * 0.5 - 0.04 * quirkStrength(player, 'finesse'), policy),
      ),
    },
  };
}

export function runtimePitcher(
  player: GamePitcher,
  team: ExhibitionTeam,
  inning: number,
  policy: DifferentiationPolicy,
  risp = false,
): GamePitcher {
  policy = formPolicy(player, team, policy);
  const { form, awareness } = modifierEffect(player, team, inning, policy);
  const exertion = policy.newQuirks
    ? quirkStrength(player, 'overexertion') * policy.newQuirks.overexertionBoost
    : 0;
  const composure = Math.max(0, Math.min(1, ((player.traits?.composure ?? 0) + 1) / 2));
  const situation = risp
    ? quirkStrength(player, 'shutdown') * (policy.newQuirks?.shutdownCommand ?? 0) -
      quirkStrength(player, 'jitters') * (policy.newQuirks?.jittersCommand ?? 0) * (1 - composure)
    : 0;
  return {
    ...player,
    traits: { ...player.traits, reads: bound((player.traits?.reads ?? 0) + awareness) },
    pitchingProfile: {
      ...player.pitchingProfile,
      command: bound(
        (player.pitchingProfile?.command ?? 0) +
          budget(
            form +
              situation +
              exertion +
              openingEffect(player, policy) +
              0.035 * quirkStrength(player, 'finesse') +
              (risp
                ? 0.07 * (quirkStrength(player, 'clutch') - quirkStrength(player, 'choker'))
                : 0),
            policy,
          ),
      ),
    },
  };
}

export function batterDecisionTuning(
  player: LineupPlayer,
  team: ExhibitionTeam,
  inning: number,
  tuning: BatterTuning,
  policy: DifferentiationPolicy,
): BatterTuning {
  const { aggressive } = modifierEffect(player, team, inning, policy);
  const patience = quirkStrength(player, 'patient') * 0.025;
  const sloth = slothStrength(player, policy.doldrums, inning);
  return {
    ...tuning,
    zoneSwingRate:
      tuning.zoneSwingRate +
      aggressive * 0.12 -
      patience * 0.3 +
      sloth * (policy.doldrums?.swing ?? 0),
    chaseSwingRate:
      tuning.chaseSwingRate + aggressive * 0.18 - patience + sloth * (policy.doldrums?.chase ?? 0),
  };
}

export function pitcherDecisionTuning(
  player: GamePitcher,
  team: ExhibitionTeam,
  inning: number,
  tuning: PitchingTuning,
  policy: DifferentiationPolicy,
): PitchingTuning {
  const { aggressive } = modifierEffect(player, team, inning, policy);
  return { ...tuning, zoneRate: Math.min(1, tuning.zoneRate + aggressive * 0.2) };
}

export function progressModifiers(
  modifiers: readonly TemporaryModifier[],
  innings: number,
  leader = 0,
  coldRecovery = 0,
): TemporaryModifier[] {
  return modifiers
    .map((effect) => {
      const normal = effect.remainingInnings - innings - (effect.kind === 'cold' ? leader * 2 : 0);
      const recovery = Math.max(
        -cohesionRecoveryLimit,
        Math.min(cohesionRecoveryLimit, coldRecovery),
      );
      const remaining =
        effect.kind === 'cold' && normal > 0 && recovery !== 0
          ? Math.min(
              effect.remainingInnings,
              normal + leader * 2 - Math.min(2, leader * 2 + recovery),
            )
          : normal;
      return { ...effect, remainingInnings: Math.max(0, remaining) };
    })
    .filter(({ remainingInnings }) => remainingInnings > 0);
}
