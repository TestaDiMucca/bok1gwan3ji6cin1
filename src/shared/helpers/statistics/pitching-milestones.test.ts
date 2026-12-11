import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { GameForfeit, TeamBoxScore } from '#models/game-result';
import { createScorecard } from '#simulation/scoring/score-game';
import { individualPitchingMilestones } from './pitching-milestones.ts';

function box(outs: number, runs = 1): TeamBoxScore {
  const score = createScorecard(exhibitionFixture, 3).boxScore().home;
  const appearance = score.pitchingAppearances![0];
  return {
    ...score,
    runs,
    pitching: { ...score.pitching, outs },
    pitchingAppearances: [{ ...appearance, outs }],
  };
}

it('credits a sole pitcher with an eight-inning complete-game shutout', () => {
  const milestone = individualPitchingMilestones(box(24), box(0, 0));
  expect(milestone).toMatchObject({
    pitcherId: exhibitionFixture.home.startingPitcher.id,
    completeGame: true,
    shutout: true,
  });
});

it('uses opponent runs, not earned runs, to decide shutouts', () => {
  expect(individualPitchingMilestones(box(27), box(0, 1))?.shutout).toBe(false);
});

it('does not award combined or forfeited games and keeps missing appearances unknown', () => {
  const team = box(27);
  const appearances = team.pitchingAppearances!;
  expect(
    individualPitchingMilestones(
      {
        ...team,
        pitchingAppearances: [
          { ...appearances[0], outs: 18 },
          {
            ...appearances[0],
            playerId: 'reliever',
            started: false,
            outs: 9,
            pitches: 0,
            hits: 0,
            runs: 0,
            walks: 0,
            strikeouts: 0,
          },
        ],
      },
      box(0, 0),
    ),
  ).toBeNull();
  expect(
    individualPitchingMilestones({ ...team, pitchingAppearances: undefined }, box(0, 0)),
  ).toBeUndefined();
  expect(individualPitchingMilestones(box(0), box(0, 0))).toBeNull();
  const forfeit: GameForfeit = {
    losingSide: 'away',
    inning: 1,
    stage: 'inGame',
    countsStats: true,
  };
  expect(individualPitchingMilestones(team, box(0, 0), forfeit)).toBeNull();
});

it('keeps complete-game credit unknown when appearance totals do not cover the team line', () => {
  const team = box(27);
  const appearance = team.pitchingAppearances![0];
  expect(
    individualPitchingMilestones(
      { ...team, pitchingAppearances: [{ ...appearance, pitches: appearance.pitches - 1 }] },
      box(0, 0),
    ),
  ).toBeUndefined();
});
