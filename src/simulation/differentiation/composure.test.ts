import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { GameBoxScore } from '#models/game-result';
import { createShakenTracker, recoverCold } from './composure.ts';
import { pitchContext } from './pitch-context.ts';
import { openingState } from '#simulation/rules/game-flow';
import { differentiationPolicy } from '#data/differentiation/policy';
import { createScorecard } from '#simulation/scoring/score-game';
import type { IncidentDetail, PlateAppearanceEvent } from '#models/game-result';

const tuning = { recoveryChance: 1, shakenChance: 1, shakenMagnitude: 0.09 };
const base = exhibitionFixture.home.startingPitcher;
const form = {
  modifiers: [
    { kind: 'cold' as const, magnitude: 0.1, remainingInnings: 27 },
    { kind: 'hot' as const, magnitude: 0.1, remainingInnings: 5 },
  ],
  cooldown: 12,
  appearances: 2,
};
const box = (lines: { playerId: string; runs: number }[]) =>
  ({ home: { pitchingAppearances: lines }, away: {} }) as unknown as GameBoxScore;

it('recovers only cold form above the strict composure threshold with a separate seeded draw', () => {
  expect(recoverCold(form, { ...base, traits: { composure: 0.6 } }, 1, tuning)).toEqual(form);
  expect(
    recoverCold(form, { ...base, traits: { composure: 0.7 } }, 1, { ...tuning, recoveryChance: 0 }),
  ).toEqual(form);
  expect(recoverCold(form, { ...base, traits: { composure: 0.7 } }, 1, tuning)).toEqual({
    ...form,
    modifiers: [form.modifiers[1]],
  });
  expect(recoverCold(form, { ...base, traits: { composure: 1 } }, 1, undefined)).toEqual(form);
  const chance = { ...tuning, recoveryChance: 0.25 };
  const outcomes = Array.from(
    { length: 100 },
    (_, seed) =>
      recoverCold(form, { ...base, traits: { composure: 1 } }, seed, chance).modifiers.length,
  );
  expect(outcomes).toContain(1);
  expect(outcomes).toContain(2);
  expect(recoverCold(form, { ...base, traits: { composure: 1 } }, 42, chance)).toEqual(
    recoverCold(form, { ...base, traits: { composure: 1 } }, 42, chance),
  );
});

it('tracks charged runs by pitcher and inning, including inherited runners', () => {
  const pitcher = { ...base, traits: { composure: -0.6 } };
  const tracker = createShakenTracker(1, tuning);
  tracker.observe('home', 1, pitcher, box([{ playerId: pitcher.id, runs: 2 }]), 1);
  expect(tracker.has(pitcher.id)).toBe(false);
  tracker.observe('home', 2, pitcher, box([{ playerId: pitcher.id, runs: 4 }]), 2);
  expect(tracker.has(pitcher.id)).toBe(false);
  tracker.observe('home', 2, pitcher, box([{ playerId: pitcher.id, runs: 5 }]), 3);
  expect(tracker.has(pitcher.id)).toBe(true);
  const replacement = { ...pitcher, id: 'relief' };
  const inherited = createShakenTracker(2, tuning);
  inherited.observe('home', 1, pitcher, box([{ playerId: pitcher.id, runs: 2 }]), 1);
  inherited.observe(
    'home',
    1,
    replacement,
    box([
      { playerId: pitcher.id, runs: 3 },
      { playerId: replacement.id, runs: 0 },
    ]),
    2,
  );
  expect(inherited.has(pitcher.id)).toBe(false);
  expect(inherited.has(replacement.id)).toBe(false);
  inherited.observe(
    'home',
    1,
    replacement,
    box([
      { playerId: pitcher.id, runs: 3 },
      { playerId: replacement.id, runs: 3 },
    ]),
    3,
  );
  expect(inherited.has(replacement.id)).toBe(true);
  const boundary = createShakenTracker(3, tuning);
  boundary.observe(
    'home',
    1,
    { ...pitcher, traits: { composure: -0.5 } },
    box([{ playerId: pitcher.id, runs: 3 }]),
    1,
  );
  expect(boundary.has(pitcher.id)).toBe(false);
});

it('applies game-only shaken form to pitcher command and velocity', () => {
  const fixture = {
    ...exhibitionFixture,
    differentiation: { modifiers: true, quirks: false },
    differentiationPolicy,
  };
  const ordinary = pitchContext(fixture, fixture.home, openingState);
  const shaken = pitchContext(fixture, fixture.home, openingState, undefined, undefined, 0.09);
  expect(shaken.pitcher.pitchingProfile!.command!).toBeLessThan(
    ordinary.pitcher.pitchingProfile!.command!,
  );
  expect(shaken.velocity).toBeLessThan(ordinary.velocity);
  expect(fixture.home.startingPitcher.modifiers).toBeUndefined();
});

it('uses actual incident scoring credits when checking for shaken form', () => {
  const scorecard = createScorecard(exhibitionFixture, 4);
  const pitcher = { ...base, traits: { composure: -1 } };
  const tracker = createShakenTracker(7, tuning);
  const kinds = ['balk', 'wildPitch', 'passedBall'] as const;
  kinds.forEach((kind, index) => {
    const runner = exhibitionFixture.away.lineup[index].id;
    const empty = [null, null, null] as const;
    const bases = [runner, null, null] as const;
    const play: PlateAppearanceEvent = {
      inning: 1,
      batting: 'away',
      batterId: runner,
      outcome: 'walk',
      outsRecorded: 0,
      scoredPlayerIds: [],
      pitches: [],
      runners: [],
      defense: [],
    };
    scorecard.record(
      play,
      {
        basesBefore: empty,
        basesAfter: bases,
        outsBefore: 0,
        reconstruct: () => ({ bases, outsRecorded: 0, scoredPlayerIds: [] }),
      },
      pitcher.id,
    );
    const incident: IncidentDetail = {
      inning: 1,
      batting: 'away',
      pitcherId: pitcher.id,
      kind,
      charge: kind,
      actions: [{ type: 'advance', runnerId: runner, from: 1, to: 4 }],
      defense: [],
    };
    scorecard.recordIncident(incident, bases, empty, [runner]);
    const before = { ...openingState, runs: { away: index, home: 0 } };
    tracker.after(
      before,
      { ...before, runs: { ...before.runs, away: index + 1 } },
      'home',
      pitcher,
      scorecard.boxScore,
      index + 1,
    );
    expect(tracker.has(pitcher.id)).toBe(index === 2);
  });
});
