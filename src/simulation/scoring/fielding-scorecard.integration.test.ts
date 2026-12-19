import { expect, it } from 'vitest';
import { exhibitionCoverageTuning } from '#data/simulation/exhibition-tuning';
import { exhibitionPitching, exhibitionV3Fixture } from '#fixtures/exhibition';
import { playGame } from '#simulation/game';
import { playGameV3 } from '#simulation/game-v3';

it('adds fielding to the live and final box only when the game enables it', () => {
  const fixture = { ...exhibitionV3Fixture, seed: 13 };
  const { staff, v3 } = exhibitionCoverageTuning;
  const carry = v3?.range.ground.firstBaseCarryDistance;
  const first = playGame(fixture, exhibitionPitching, exhibitionCoverageTuning, 7).next();
  if (first.done) throw new Error('Expected a pitch in the new engine.');
  expect(first.value.boxScore.home.fielding).toHaveLength(10);
  const frames = [
    ...playGameV3(
      fixture,
      exhibitionPitching,
      exhibitionCoverageTuning,
      3,
      undefined,
      staff,
      carry,
      { fielding: true },
    ),
  ];
  const legacy = [
    ...playGameV3(
      fixture,
      exhibitionPitching,
      exhibitionCoverageTuning,
      3,
      undefined,
      staff,
      carry,
    ),
  ];
  expect(frames[0].boxScore.home.fielding).toHaveLength(10);
  expect(frames[0].boxScore.away.fielding).toEqual([
    expect.objectContaining({ position: 'DH', games: 1, starts: 1 }),
  ]);
  expect('fielding' in legacy[0].boxScore.home).toBe(false);
  expect(frames.map(({ event, position, lineScore }) => ({ event, position, lineScore }))).toEqual(
    legacy.map(({ event, position, lineScore }) => ({ event, position, lineScore })),
  );
  const final = frames.at(-1)?.result;
  expect(final).toBeDefined();
  for (const team of [final!.away, final!.home]) {
    const lines = team.fielding!;
    expect(lines.reduce((total, line) => total + line.outs, 0)).toBe(team.pitching.outs * 9);
    expect(lines.reduce((total, line) => total + line.putouts, 0)).toBe(team.pitching.outs);
    expect(lines.reduce((total, line) => total + line.errors, 0)).toBe(team.errors);
  }
});
