import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { newQuirkTuning as tuning } from '#data/differentiation/new-quirk-tuning';
import { differentiationPolicy } from '#data/differentiation/policy';
import { runtimePitcher } from './runtime.ts';
import { applyDowners } from './downer.ts';
import { enforcedStrength } from './enforcer.ts';
import { chooseSteal, resolveSteal } from '#simulation/decisions/stealing';
import { openingState } from '#simulation/rules/game-flow';
import { standardV21 } from '#data/simulation/profiles/slice1/standard-v21';

it('changes active pitcher command with runners in scoring position and respects composure', () => {
  const team = exhibitionFixture.home;
  const base = {
    ...team.startingPitcher,
    pitchingProfile: { ...team.startingPitcher.pitchingProfile, command: 0 },
    traits: { composure: -1 },
  };
  const policy = { ...differentiationPolicy, newQuirks: tuning };
  const pitcher = (key: 'jitters' | 'shutdown') => ({ ...base, quirks: [{ key, strength: 1 }] });
  expect(runtimePitcher(pitcher('jitters'), team, 1, policy, false).pitchingProfile?.command).toBe(
    0,
  );
  expect(
    runtimePitcher(pitcher('jitters'), team, 1, policy, true).pitchingProfile?.command,
  ).toBeLessThan(0);
  expect(
    runtimePitcher(pitcher('shutdown'), team, 1, policy, true).pitchingProfile?.command,
  ).toBeGreaterThan(0);
  expect(
    runtimePitcher({ ...pitcher('jitters'), traits: { composure: 1 } }, team, 1, policy, true)
      .pitchingProfile?.command,
  ).toBe(0);
});

it('raises steal intent and success only when the pitcher quirk is enabled', () => {
  const offense = exhibitionFixture.away;
  const defense = {
    ...exhibitionFixture.home,
    startingPitcher: {
      ...exhibitionFixture.home.startingPitcher,
      quirks: [{ key: 'longWindup' as const, strength: 1 }],
    },
  };
  const state = {
    ...openingState,
    bases: [offense.lineup[0].id, null, null] as [string, null, null],
  };
  const v3 = standardV21.v3;
  const baseline = chooseSteal(state, offense, defense, v3, () => 0)!;
  const windup = chooseSteal(state, offense, defense, v3, () => 0, true)!;
  expect(baseline.windup).toBeUndefined();
  expect(windup.windup).toBe(1);
  const pitch = { kind: 'fastball' as const, velocity: 90, x: 0, y: 0 };
  const draw = () => 1 - baseline.baseline - baseline.ratingDelta;
  expect(resolveSteal(windup, pitch, 'right', state, 0, v3, draw).outcome).toBe('stolenBase');
});

it('applies each Downer to personal hot streaks and protects targets with composure', () => {
  const [first, second] = exhibitionFixture.away.lineup;
  const hot = {
    modifiers: [{ kind: 'hot' as const, magnitude: 0.1, remainingInnings: 9 }],
    cooldown: 0,
    appearances: 1,
  };
  const players = [
    { ...first, quirks: [{ key: 'downer' as const, strength: 1 }] },
    { ...second, traits: { composure: -1 } },
  ];
  const forms = { [second.id]: hot };
  const always = { ...tuning, downerChance: 1 };
  applyDowners(forms, players, 1, always);
  expect(forms[second.id].modifiers).toHaveLength(0);
  const protectedForms = { [second.id]: hot };
  applyDowners(
    protectedForms,
    [players[0], { ...players[1], traits: { composure: 1 } }],
    1,
    always,
  );
  expect(protectedForms[second.id].modifiers).toHaveLength(1);
});

it('restores suppressed player quirks when the Enforcer is absent', () => {
  const player = { quirks: [{ key: 'volatile' as const, strength: 1 }] };
  const team = { managerQuirks: [{ key: 'enforcer' as const, strength: 1 }] };
  expect(enforcedStrength(player, 'volatile', team)).toBe(0);
  expect(enforcedStrength(player, 'volatile', { ...team, managerAbsent: true })).toBe(1);
});
