import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { careerTotals, gameCredits } from './career-totals.ts';

it('aggregates recorded incident counts and retains unknown historical totals', () => {
  const pitcher = exhibitionFixture.home.startingPitcher.id;
  const box = createScorecard(exhibitionFixture, 4).boxScore().home;
  const newBox = { ...box, pitchingAppearances: box.pitchingAppearances!.map((line) => ({ ...line, details: { ...line.details, wildPitches: 2, balks: 1, pickoffs: 3 } })) };
  const meta = { homers: 0, homeRunsAllowed: 0, engine: 7 };
  const current = gameCredits(newBox, pitcher, pitcher, meta);
  expect(current.pitching).toMatchObject({ wildPitches: 2, balks: 1, pickoffs: 3 });
  const totals = careerTotals();
  totals.add(current);
  expect(totals.read().pitching).toMatchObject({ wildPitches: 2, balks: 1, pickoffs: 3 });
  const old = gameCredits({ ...newBox, details: { ...newBox.details!, scoringVersion: 3 } }, pitcher, pitcher, meta);
  totals.add(old);
  expect(totals.read().pitching).toMatchObject({ wildPitches: null, balks: null, pickoffs: null });
});

it('retains passed-ball coverage across career fielding totals', () => {
  const catcher = exhibitionFixture.home.lineup.find(({ position }) => position === 'C')!.id;
  const box = createScorecard(exhibitionFixture, 4).boxScore().home;
  const fielding = [{ playerId: catcher, position: 'C' as const, games: 1, starts: 1, outs: 3, putouts: 1, assists: 0, errors: 0, doublePlays: 0, passedBalls: 2 }];
  const meta = { homers: 0, homeRunsAllowed: 0, engine: 7 };
  const totals = careerTotals();
  totals.add(gameCredits({ ...box, fielding }, catcher, undefined, meta));
  expect(totals.read().fielding[0].passedBalls).toBe(2);
  totals.add(gameCredits({ ...box, fielding, details: { ...box.details!, scoringVersion: 3 } }, catcher, undefined, meta));
  expect(totals.read().fielding[0].passedBalls).toBeNull();
});
