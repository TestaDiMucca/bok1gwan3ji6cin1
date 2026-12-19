import { expect, it, vi } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { resolveForceRace } from './force-race.ts';
import { forceRaceTestTuning as tuning } from './force-race.fixture.ts';

const batter = exhibitionFixture.away.lineup[0];
const first = exhibitionFixture.away.lineup[1].id;
const input = {
  outcome: 'groundout' as const,
  contact: { x: 0, y: 0.35, kind: 'groundBall' as const, launchAngle: 0, fielder: 'SS' as const },
  context: { batterId: batter.id, bases: [first, null, null] as const, outs: 0 },
  offense: exhibitionFixture.away,
  defense: exhibitionFixture.home,
  batter,
};

it('leaves legacy paths untouched and does not draw outside eligible plays', () => {
  const random = vi.fn(() => 0);
  expect(resolveForceRace(input, undefined, random, random)).toBeUndefined();
  expect(
    resolveForceRace({ ...input, context: { ...input.context, outs: 2 } }, tuning, random, random),
  ).toBeUndefined();
  expect(random).not.toHaveBeenCalled();
});

it('records safe force attempts, a single force, and a double play', () => {
  const slow = { ...tuning, reactionMs: 5000 };
  const safe = resolveForceRace(
    input,
    slow,
    () => 0.5,
    () => 0.5,
  )!;
  expect(safe.play).toMatchObject({
    outcome: 'fieldersChoice',
    outsRecorded: 0,
    bases: [batter.id, first, null],
  });
  const relaySlow = { ...tuning, relayExchangeMs: 5000 };
  expect(
    resolveForceRace(
      input,
      relaySlow,
      () => 0,
      () => 0.5,
    )!.play,
  ).toMatchObject({ outcome: 'fieldersChoice', outsRecorded: 1 });
  expect(
    resolveForceRace(
      input,
      tuning,
      () => 0,
      () => 0,
    )!.play,
  ).toMatchObject({ outcome: 'doublePlay', outsRecorded: 2 });
});

it('advances forced runners on a missed force and preserves an unforced runner', () => {
  const slow = { ...tuning, reactionMs: 5000 };
  const loaded = {
    ...input,
    context: { ...input.context, bases: [first, 'second', 'third'] as const },
  };
  expect(
    resolveForceRace(
      loaded,
      slow,
      () => 0.5,
      () => 0.5,
    )!.play,
  ).toMatchObject({ bases: [batter.id, first, 'second'], scoredPlayerIds: ['third'] });
  const corners = {
    ...input,
    context: { ...input.context, bases: [first, null, 'third'] as const },
  };
  expect(
    resolveForceRace(
      corners,
      slow,
      () => 0.5,
      () => 0.5,
    )!.play,
  ).toMatchObject({ bases: [batter.id, first, 'third'], scoredPlayerIds: [] });
});

it('reports ordered ball timings and runner arrivals consistent with sampled outcomes', () => {
  const uncertain = { ...tuning, raceSpreadMs: 100000 };
  const safe = resolveForceRace(
    input,
    uncertain,
    () => 0.99,
    () => 0,
  )!;
  expect(safe.fielding.arrivalMs).toBeGreaterThanOrEqual(safe.fielding.reactionMs);
  expect(safe.fielding.possessionMs).toBeGreaterThanOrEqual(safe.fielding.arrivalMs);
  expect(safe.fielding.releaseMs).toBeGreaterThanOrEqual(safe.fielding.possessionMs);
  expect(safe.secondMs).toBeGreaterThan(safe.fielding.releaseMs);
  expect(safe.runnerSecondMs).toBeLessThan(safe.secondMs);
  expect(safe.firstMs).toBeUndefined();
  const forceOnly = resolveForceRace(
    input,
    uncertain,
    () => 0,
    () => 0.99,
  )!;
  expect(forceOnly.runnerSecondMs).toBeGreaterThan(forceOnly.secondMs);
  expect(forceOnly.relayReleaseMs!).toBeGreaterThan(forceOnly.secondMs);
  expect(forceOnly.firstMs!).toBeGreaterThan(forceOnly.relayReleaseMs!);
  expect(forceOnly.batterFirstMs!).toBeLessThan(forceOnly.firstMs!);
  const double = resolveForceRace(
    input,
    uncertain,
    () => 0,
    () => 0,
  )!;
  expect(double.runnerSecondMs).toBeGreaterThan(double.secondMs);
  expect(double.batterFirstMs!).toBeGreaterThan(double.firstMs!);
});
