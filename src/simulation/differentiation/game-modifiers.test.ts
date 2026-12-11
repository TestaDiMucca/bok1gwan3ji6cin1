import { expect, it } from 'vitest';
import { exhibitionFixture as base, exhibitionPitching } from '#fixtures/exhibition';
import { gameModifierPolicy, gameModifierPolicyV2 } from '#data/simulation/game-modifiers';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { contactProbability } from '#simulation/decisions/pitch-contact/batting/contact-probability';
import { selectPitch } from '#simulation/decisions/pitch-contact/pitching';
import { randomFor } from '#helpers/generation/selection';
import type { GameModifierKind } from '#models/game-modifiers';
import {
  chooseGameModifier,
  gameModifierEffects,
  modifierContact,
  modifierPitcher,
  modifierPitching,
} from './game-modifiers.ts';
const eligible = Array.from({ length: 100 }, (_, seed) => seed).find(
  (seed) => randomFor(seed, 'game-modifier/gate')() < 0.1,
)!;
const fixture = { ...base, seed: eligible };
function forced(kind: GameModifierKind) {
  return chooseGameModifier(fixture, {
    ...gameModifierPolicy,
    choices: gameModifierPolicy.choices.filter((choice) => choice.kind === kind),
  })!;
}
it('has one capped gate, the requested weights, and separate repeatable target selection', () => {
  expect(
    Object.fromEntries(gameModifierPolicy.choices.map(({ kind, weight }) => [kind, weight])),
  ).toEqual({
    pitchingDuel: 1,
    slugfest: 1,
    marathon: 1,
    luckyBatter: 2,
    luckyPitcher: 1,
    windyDay: 2,
    rainyDay: 2,
  });
  for (let seed = 0; seed < 1000; seed++) {
    const game = { ...fixture, seed };
    const selected = chooseGameModifier(game, gameModifierPolicy);
    expect(Boolean(selected)).toBe(randomFor(seed, 'game-modifier/gate')() < 0.1);
    expect(chooseGameModifier(game, { ...gameModifierPolicy, chance: 1 })).toEqual(selected);
    expect(chooseGameModifier(game, gameModifierPolicy)).toEqual(selected);
  }
  for (const chance of [0, -1, NaN, Infinity])
    expect(chooseGameModifier(fixture, { ...gameModifierPolicy, chance })).toBeUndefined();
  expect(chooseGameModifier(fixture)).toBeUndefined();
  expect([...fixture.away.lineup, ...fixture.home.lineup].map(({ id }) => id)).toContain(
    forced('luckyBatter').targetId,
  );
  expect([fixture.away.startingPitcher.id, fixture.home.startingPitcher.id]).toContain(
    forced('luckyPitcher').targetId,
  );
  expect(forced('windyDay').targetId).toBeUndefined();
});

it('applies one seeded Wildcard increase after capping the base policy', () => {
  const choice = gameModifierPolicy.choices.find(({ kind }) => kind === 'slugfest')!;
  const policy = { ...gameModifierPolicy, chance: 0.05, choices: [choice] };
  const seed = Array.from({ length: 10000 }, (_, value) => value).find((value) => {
    const draw = randomFor(value, 'game-modifier/gate')();
    return draw >= 0.05 && draw < 0.06;
  })!;
  const manager = {
    managerQuirks: [{ key: 'wildcard' as const, strength: 1 }],
    managerQuirkTuning: { wildcard: { modifierChanceMultiplier: 1.2 } },
  };
  const fixture = {
    ...base,
    seed,
    away: { ...base.away, managerQuirks: [], managerQuirkTuning: undefined },
    home: { ...base.home, managerQuirks: [], managerQuirkTuning: undefined },
  };
  const away = { ...fixture.away, ...manager };
  const home = { ...fixture.home, ...manager };
  expect(chooseGameModifier(fixture, policy)).toBeUndefined();
  const single = chooseGameModifier({ ...fixture, away }, policy);
  expect(single?.kind).toBe('slugfest');
  expect(chooseGameModifier({ ...fixture, away, home }, policy)).toEqual(single);
  const cappedSeed = Array.from({ length: 10000 }, (_, value) => value).find((value) => {
    const draw = randomFor(value, 'game-modifier/gate')();
    return draw >= 0.1 && draw < 0.12;
  })!;
  expect(
    chooseGameModifier({ ...fixture, seed: cappedSeed, away, home }, { ...policy, chance: 0.1 }),
  ).toBeDefined();
  expect(
    chooseGameModifier({ ...fixture, away: { ...away, managerQuirkTuning: undefined } }, policy),
  ).toBeUndefined();
  expect(
    chooseGameModifier({ ...fixture, away: { ...away, managerAbsent: true } }, policy),
  ).toBeUndefined();
});

it('applies Wildcard to the production V16 rate without stacking or leaking through frozen gates', () => {
  const policy = standardV16.gameModifiers!;
  const seed = Array.from({ length: 10000 }, (_, value) => value).find((value) => {
    const draw = randomFor(value, 'game-modifier/gate')();
    return draw >= policy.chance && draw < policy.chance * 1.2;
  })!;
  const frozenBase = {
    ...base,
    seed,
    away: {
      ...base.away,
      managerQuirks: [],
      managerQuirkTuning: standardV16.managerQuirkTuning,
    },
    home: {
      ...base.home,
      managerQuirks: [],
      managerQuirkTuning: standardV16.managerQuirkTuning,
    },
  };
  const wildcard = {
    managerQuirks: [{ key: 'wildcard' as const, strength: 1 }],
    managerQuirkTuning: standardV16.managerQuirkTuning,
  };
  const one = chooseGameModifier(
    { ...frozenBase, away: { ...frozenBase.away, ...wildcard } },
    policy,
  );
  expect(chooseGameModifier(frozenBase, policy)).toBeUndefined();
  expect(one).toBeDefined();
  expect(
    chooseGameModifier(
      {
        ...frozenBase,
        away: { ...frozenBase.away, ...wildcard },
        home: { ...frozenBase.home, ...wildcard },
      },
      policy,
    ),
  ).toEqual(one);
  const stackingSeed = Array.from({ length: 10000 }, (_, value) => value).find((value) => {
    const draw = randomFor(value, 'game-modifier/gate')();
    return draw >= policy.chance * 1.2 && draw < policy.chance * 1.2 ** 2;
  })!;
  const oneBelowStacking = chooseGameModifier(
    {
      ...frozenBase,
      seed: stackingSeed,
      away: { ...frozenBase.away, ...wildcard },
    },
    policy,
  );
  const twoBelowStacking = chooseGameModifier(
    {
      ...frozenBase,
      seed: stackingSeed,
      away: { ...frozenBase.away, ...wildcard },
      home: { ...frozenBase.home, ...wildcard },
    },
    policy,
  );
  expect(oneBelowStacking).toBeUndefined();
  expect(twoBelowStacking).toBeUndefined();
  expect(
    chooseGameModifier(
      {
        ...frozenBase,
        away: { ...frozenBase.away, ...wildcard, managerQuirks: undefined },
      },
      policy,
    ),
  ).toBeUndefined();
  expect(
    chooseGameModifier(
      {
        ...frozenBase,
        away: { ...frozenBase.away, ...wildcard, managerQuirkTuning: undefined },
      },
      policy,
    ),
  ).toBeUndefined();
  const always = chooseGameModifier(
    {
      ...frozenBase,
      away: {
        ...frozenBase.away,
        ...wildcard,
        managerQuirkTuning: { wildcard: { modifierChanceMultiplier: 100 } },
      },
      seed: 39,
    },
    { ...policy, chance: 100 },
  );
  expect(always).toBeDefined();
});
it('suppresses a selected weather modifier at a dome without rerolling', () => {
  const seed = Array.from({ length: 1000 }, (_, value) => value).find(
    (value) =>
      randomFor(value, 'game-modifier/gate')() < 0.1 &&
      randomFor(value, 'game-modifier/kind')() < 0.5,
  )!;
  const choices = [
    { kind: 'windyDay' as const, weight: 1, effects: { airCarry: 1.15 } },
    { kind: 'slugfest' as const, weight: 1, effects: { hitScale: 1.35 } },
  ];
  const eligible = { ...fixture, seed };
  const policy = { ...gameModifierPolicy, chance: 1, choices };
  expect(chooseGameModifier(eligible, policy)?.kind).toBe('windyDay');
  expect(
    chooseGameModifier(
      {
        ...eligible,
        parkContext: {
          id: 'park',
          revision: 1,
          cityId: 'city',
          city: 'City',
          name: 'Dome',
          capacity: 30000,
          tier: 'earth',
          wallDistances: { leftField: 330, centerField: 400, rightField: 330 },
          quirks: [{ key: 'domed', strength: 1 }],
          policy: {
            version: 1,
            neutralWalls: { leftField: 330, centerField: 400, rightField: 330 },
            directionalWallCutoff: 0.28,
            suppressedWeatherModifiers: ['windyDay', 'rainyDay'],
            passionateFansContactScale: 1.05,
            maximumContactScale: 4,
          },
        },
      },
      policy,
    ),
  ).toBeUndefined();
});
it('keeps luck on its selected player and recomputes marathon effects as the lead changes', () => {
  const luck = forced('luckyBatter');
  const score = { batting: 'away' as const, runs: { away: 1, home: 2 } };
  expect(
    gameModifierEffects({ ...fixture, gameModifier: luck }, score, luck.targetId!, 'p'),
  ).toEqual({ contactScale: 4 });
  expect(
    gameModifierEffects({ ...fixture, gameModifier: luck }, score, 'replacement', 'p'),
  ).toBeUndefined();
  const pitcher = forced('luckyPitcher');
  expect(
    gameModifierEffects({ ...fixture, gameModifier: pitcher }, score, 'b', pitcher.targetId!),
  ).toEqual({ whiffScale: 4 });
  expect(
    gameModifierEffects({ ...fixture, gameModifier: pitcher }, score, 'b', 'reliever'),
  ).toBeUndefined();
  const marathon = { ...fixture, gameModifier: forced('marathon') };
  expect(gameModifierEffects(marathon, score, 'b', 'p')).toEqual(marathon.gameModifier.effects);
  expect(
    gameModifierEffects(marathon, { ...score, runs: { away: 2, home: 2 } }, 'b', 'p'),
  ).toBeUndefined();
  expect(
    gameModifierEffects(marathon, { ...score, runs: { away: 3, home: 2 } }, 'b', 'p'),
  ).toBeUndefined();
  expect(
    gameModifierEffects(marathon, { batting: 'home', runs: { away: 3, home: 2 } }, 'b', 'p'),
  ).toEqual(marathon.gameModifier.effects);
});
it('amplifies pitching or batting without mutating frozen player profiles and keeps omitted effects inert', () => {
  const pitcher = fixture.home.startingPitcher;
  const duel = forced('pitchingDuel').effects;
  const before = JSON.stringify(pitcher);
  expect(modifierPitcher(pitcher, duel).pitchingProfile!.command).toBeGreaterThan(
    pitcher.pitchingProfile?.command ?? 0,
  );
  expect(modifierPitching(standardV8.pitching, duel).zoneRate).toBeGreaterThan(
    standardV8.pitching.zoneRate,
  );
  const slug = modifierContact(standardV8, forced('slugfest').effects);
  expect(slug.fairBall.find(([kind]) => kind === 'single')![1]).toBeGreaterThan(
    standardV8.fairBall.find(([kind]) => kind === 'single')![1],
  );
  expect(JSON.stringify(pitcher)).toBe(before);
  expect(modifierPitcher(pitcher)).toBe(pitcher);
  expect(modifierPitching(standardV8.pitching)).toBe(standardV8.pitching);
  expect(modifierContact(standardV8)).toBe(standardV8);
});

it('freezes blowout on one defensive team for all its pitchers', () => {
  const choice = gameModifierPolicyV2.choices.find(({ kind }) => kind === 'blowout')!;
  const modifier = chooseGameModifier(fixture, { ...gameModifierPolicyV2, choices: [choice] })!;
  expect(['home', 'away']).toContain(modifier.targetSide);
  const batting = modifier.targetSide === 'home' ? 'away' : 'home';
  const state = { batting, runs: { home: 0, away: 0 } } as const;
  const game = { ...fixture, gameModifier: modifier };
  const effects = gameModifierEffects(game, state, 'batter', 'replacement');
  expect(effects).toEqual({ pitchingEffectivenessScale: 0.7 });
  expect(modifierPitching(standardV16.pitching, effects).zoneRateScale).toBe(0.7);
  expect(contactProbability(0.8, effects)).toBeCloseTo(0.86);
  expect(
    gameModifierEffects(
      game,
      { ...state, batting: batting === 'away' ? 'home' : 'away' },
      'batter',
      'pitcher',
    ),
  ).toBeUndefined();
  expect(chooseGameModifier(fixture, { ...gameModifierPolicyV2, choices: [choice] })).toEqual(
    modifier,
  );
  const targets = new Set(
    Array.from(
      { length: 100 },
      (_, seed) =>
        chooseGameModifier({ ...fixture, seed }, { ...gameModifierPolicyV2, choices: [choice] })
          ?.targetSide,
    ).filter((side) => side !== undefined),
  );
  expect(targets).toEqual(new Set(['away', 'home']));
});

it('scales the full three-ball zone probability after the ordinary cap', () => {
  const tuning = {
    ...standardV16.pitching,
    zoneRate: 0.8,
    threeBallZoneBoost: 0.4,
  };
  const pitchAt = (roll: number) => {
    const draws = [0.5, 0.5, roll, 0.5, 0.5, 0.5, 0.5];
    return selectPitch(
      exhibitionPitching.home,
      { balls: 3, strikes: 0 },
      modifierPitching(tuning, { pitchingEffectivenessScale: 0.7 }),
      () => draws.shift() ?? 0.5,
    );
  };
  const inside = pitchAt(0.699);
  const outside = pitchAt(0.701);
  expect(Math.max(Math.abs(inside.x), Math.abs(inside.y))).toBeLessThanOrEqual(1);
  expect(Math.max(Math.abs(outside.x), Math.abs(outside.y))).toBeGreaterThan(1);
});

it('raises existing misplay and throwing chances by 10% without changing prior tuning', () => {
  const errors = modifierContact(standardV16, { fieldingErrorScale: 1.1 });
  expect(errors.v3.range.errorScale).toBe(1.1);
  expect(errors.v3.extendedQuirks.throwErrorChance).toBeCloseTo(
    standardV16.v3.extendedQuirks.throwErrorChance * 1.1,
  );
  expect(gameModifierPolicy.choices.map(({ kind }) => kind)).not.toContain('blowout');
  expect(standardV16.gameModifiers).toEqual(gameModifierPolicyV2);
});
