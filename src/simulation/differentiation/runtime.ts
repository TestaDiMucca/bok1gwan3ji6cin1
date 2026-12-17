import type { DifferentiationPolicy } from '#models/differentiation';
import type { TemporaryModifier } from '#models/differentiation';
import type { ExhibitionTeam, GamePitcher, LineupPlayer, Player } from '#models/exhibition';
import type { BatterTuning, PitchingTuning } from '#simulation/models/tuning';
import { quirkStrength } from './quirks.ts';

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
  const form = active.reduce(
    (sum, effect) =>
      sum +
      (effect.kind === 'hot' ? effect.magnitude : effect.kind === 'cold' ? -effect.magnitude : 0),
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
  const clutch = risp
    ? 0.07 * (quirkStrength(player, 'clutch') - quirkStrength(player, 'choker'))
    : 0;
  const effect = budget(form + openingEffect(player, policy) + clutch, policy);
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
          budget(effect - aggressive * 0.3 + 0.03 * quirkStrength(player, 'finesse'), policy),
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
  return {
    ...player,
    traits: { ...player.traits, reads: bound((player.traits?.reads ?? 0) + awareness) },
    pitchingProfile: {
      ...player.pitchingProfile,
      command: bound(
        (player.pitchingProfile?.command ?? 0) +
          budget(
            form +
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
  return {
    ...tuning,
    zoneSwingRate: tuning.zoneSwingRate + aggressive * 0.12 - patience * 0.3,
    chaseSwingRate: tuning.chaseSwingRate + aggressive * 0.18 - patience,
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
): TemporaryModifier[] {
  return modifiers
    .map((effect) => ({
      ...effect,
      remainingInnings: Math.max(
        0,
        effect.remainingInnings - innings - (effect.kind === 'cold' ? leader * 2 : 0),
      ),
    }))
    .filter(({ remainingInnings }) => remainingInnings > 0);
}
