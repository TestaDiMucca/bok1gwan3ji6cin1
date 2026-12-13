import type { PitcherProfile } from '#models/player-profile';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import type { ExhibitionFixture } from '#models/exhibition';
import type { GameModifier, GameModifierEffects, GameModifierPolicy } from '#models/game-modifiers';
import { randomFor, pick } from '#helpers/generation/selection';
import { sampleWeighted } from '#helpers/generation/weighted-pool';
import type { GameState } from '#simulation/rules/game-flow';
import type { PitchingTuning, SimulationTuning } from '#simulation/models/tuning';
import { suppressesParkWeather } from './park-effects.ts';
import { managerQuirkStrength } from '#simulation/decisions/managers/personalities/policy';

/** Called only for new games. Playback never rolls a modifier. */
export function chooseGameModifier(
  fixture: ExhibitionFixture,
  policy?: GameModifierPolicy,
): GameModifier | undefined {
  const wildcardMultiplier = [fixture.away, fixture.home].reduce((maximum, team) => {
    const multiplier = team.managerQuirkTuning?.wildcard?.modifierChanceMultiplier;
    if (
      team.managerAbsent ||
      managerQuirkStrength(team.managerQuirks, 'wildcard') === 0 ||
      multiplier === undefined ||
      !Number.isFinite(multiplier) ||
      multiplier < 1
    )
      return maximum;
    return Math.max(maximum, multiplier);
  }, 1);
  const chance = policy
    ? Math.min(1, Math.min(0.1, Math.max(0, policy.chance)) * wildcardMultiplier)
    : 0;
  if (
    !policy ||
    !Number.isFinite(policy.chance) ||
    policy.chance <= 0 ||
    randomFor(fixture.seed, 'game-modifier/gate')() >= chance
  )
    return undefined;
  const chosen = sampleWeighted(
    policy.choices,
    1,
    randomFor(fixture.seed, 'game-modifier/kind'),
  )[0];
  if (!chosen || suppressesParkWeather(fixture.parkContext, chosen.kind)) return undefined;
  return gameModifierForChoice(fixture, chosen);
}

export function gameModifierForChoice(
  fixture: ExhibitionFixture,
  chosen: GameModifierPolicy['choices'][number],
): GameModifier | undefined {
  const targets =
    chosen.kind === 'luckyBatter'
      ? [...fixture.away.lineup, ...fixture.home.lineup].map(({ id }) => id)
      : [fixture.away.startingPitcher.id, fixture.home.startingPitcher.id];
  const targeted = chosen.kind === 'luckyBatter' || chosen.kind === 'luckyPitcher';
  if (targeted && !targets.length) return undefined;
  return {
    version: 1,
    kind: chosen.kind,
    effects: { ...chosen.effects },
    ...(targeted && { targetId: pick(targets, randomFor(fixture.seed, 'game-modifier/target')) }),
    ...(chosen.kind === 'blowout' && {
      targetSide: pick(['away', 'home'] as const, randomFor(fixture.seed, 'game-modifier/target')),
    }),
  };
}
export function gameModifierEffects(
  fixture: ExhibitionFixture,
  state: Pick<GameState, 'batting' | 'runs'>,
  batterId: string,
  pitcherId: string,
): GameModifierEffects | undefined {
  const modifier = fixture.gameModifier;
  if (!modifier) return undefined;
  if (modifier.kind === 'luckyBatter' && modifier.targetId !== batterId) return undefined;
  if (modifier.kind === 'luckyPitcher' && modifier.targetId !== pitcherId) return undefined;
  if (
    modifier.kind === 'blowout' &&
    modifier.targetSide !== (state.batting === 'away' ? 'home' : 'away')
  )
    return undefined;
  if (
    modifier.kind === 'marathon' &&
    state.runs[state.batting] >= state.runs[state.batting === 'away' ? 'home' : 'away']
  )
    return undefined;
  return modifier.effects;
}
export function modifierPitching(
  tuning: PitchingTuning,
  effects?: GameModifierEffects,
): PitchingTuning {
  if (effects?.zoneShift === undefined && effects?.pitchingEffectivenessScale === undefined)
    return tuning;
  return {
    ...tuning,
    ...(effects.zoneShift !== undefined && {
      zoneRate: Math.max(0, Math.min(1, tuning.zoneRate + effects.zoneShift)),
    }),
    ...(effects.pitchingEffectivenessScale !== undefined && {
      zoneRateScale: (tuning.zoneRateScale ?? 1) * effects.pitchingEffectivenessScale,
    }),
  };
}
export function modifierContact<T extends SimulationTuning>(
  tuning: T,
  effects?: GameModifierEffects,
): T {
  if (
    effects?.hitScale === undefined &&
    effects?.airCarry === undefined &&
    effects?.fieldingErrorScale === undefined
  )
    return tuning;
  const scale = (
    entry: SimulationTuning['fairBall'][number],
  ): SimulationTuning['fairBall'][number] => [
    entry[0],
    entry[1] *
      (['single', 'double', 'triple', 'homeRun'].includes(entry[0]) ? (effects?.hitScale ?? 1) : 1),
  ];
  const [first, ...rest] = tuning.fairBall;
  return {
    ...tuning,
    ...(effects?.hitScale !== undefined && { fairBall: [scale(first), ...rest.map(scale)] }),
    ...(effects?.airCarry !== undefined && {
      contact: { ...tuning.contact, airCarry: (tuning.contact.airCarry ?? 1) * effects.airCarry },
    }),
    ...(effects?.fieldingErrorScale !== undefined &&
      tuning.v3 && {
        v3: scaleFieldingErrors(tuning.v3, effects.fieldingErrorScale),
      }),
  };
}

function scaleFieldingErrors(v3: NonNullable<SimulationTuning['v3']>, scale: number) {
  const { range, extendedQuirks } = v3;
  return {
    ...v3,
    range: {
      ...range,
      errorScale: (range.errorScale ?? 1) * scale,
    },
    ...(extendedQuirks && {
      extendedQuirks: {
        ...extendedQuirks,
        throwErrorChance: Math.min(1, extendedQuirks.throwErrorChance * scale),
      },
    }),
  };
}

export function modifierPitcher<T extends { readonly pitchingProfile?: PitcherProfile }>(
  pitcher: T,
  effects?: GameModifierEffects,
): T {
  if (effects?.commandShift === undefined) return pitcher;
  return {
    ...pitcher,
    pitchingProfile: {
      ...pitcher.pitchingProfile,
      command: Math.max(
        -1,
        Math.min(1, boundedRating(pitcher.pitchingProfile?.command) + effects.commandShift),
      ),
    },
  };
}
