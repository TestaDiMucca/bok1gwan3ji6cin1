import { expect, it, vi } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { resolveForceRace } from '#simulation/decisions/defense/force-race';
import { forceRaceTestTuning } from '#simulation/decisions/defense/force-race.fixture';
import { runnerInterference } from './runner-interference.ts';

const batter = exhibitionFixture.away.lineup[0];
const input = {
  outcome: 'groundout' as const,
  contact: { x: 0, y: 0.35, kind: 'groundBall' as const, launchAngle: 0, fielder: 'SS' as const },
  context: { batterId: batter.id, bases: ['r1', 'r2', 'r3'] as const, outs: 1 },
  offense: exhibitionFixture.away,
  defense: exhibitionFixture.home,
  batter,
};

it('kills a close throw for intentional hindrance and returns other runners', () => {
  const race = resolveForceRace(
    input,
    { ...forceRaceTestTuning, raceSpreadMs: 100000 },
    () => 0.99,
    () => 0,
  )!;
  if (race.firstMs !== undefined) throw new Error('Expected a missed force.');
  const close = { ...race, runnerSecondMs: race.secondMs };
  const result = runnerInterference(close, input, 400, 1, () => 0);
  expect(result.play).toMatchObject({
    outcome: 'fieldersChoice',
    bases: [batter.id, 'r2', 'r3'],
    outsRecorded: 1,
    scoredPlayerIds: [],
    retirements: [{ playerId: 'r1', base: 2 }],
  });
  expect(result.play.liveBallRulings?.[0].kind).toBe('runnerInterference');
  expect(result.play.liveBallDefense?.at(-1)?.retires).toBe('r1');
});

it('leaves a distant runner or a relay alone without rolling', () => {
  const race = resolveForceRace(
    input,
    forceRaceTestTuning,
    () => 0,
    () => 0,
  )!;
  const roll = vi.fn(() => 0);
  expect(runnerInterference(race, input, 400, 1, roll)).toBe(race);
  expect(roll).not.toHaveBeenCalled();
});
