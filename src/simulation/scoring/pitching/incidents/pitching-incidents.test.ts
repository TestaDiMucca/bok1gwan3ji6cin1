import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { IncidentDetail, PlateAppearanceEvent } from '#models/game-result';
import { plateAppearanceCredits } from '#simulation/scoring/plate-appearance-credits';
import { createPitchingAppearances } from '#simulation/scoring/pitching/pitching-appearances';

function setup() {
  const scorer = createPitchingAppearances(exhibitionFixture);
  const starter = exhibitionFixture.home.startingPitcher.id;
  const play: PlateAppearanceEvent = {
    inning: 1,
    batting: 'away',
    batterId: 'r',
    outcome: 'walk',
    outsRecorded: 0,
    scoredPlayerIds: [],
    pitches: [],
    runners: [],
    defense: [],
  };
  const context = {
    basesBefore: [null, null, null] as const,
    basesAfter: ['r', null, null] as const,
    outsBefore: 0,
    reconstruct: () => ({
      bases: ['r', null, null] as const,
      outsRecorded: 0,
      scoredPlayerIds: [],
    }),
  };
  scorer.record(play, context, plateAppearanceCredits(play, context), starter);
  scorer.enterPitcher('home', 'relief', { inning: 1, outs: 0, bases: ['r', null, null] });
  return { scorer, starter };
}

function event(
  kind: IncidentDetail['kind'],
  charge: IncidentDetail['charge'],
  from: 1 | 2 | 3,
  to: 2 | 3 | 4,
): IncidentDetail {
  return {
    inning: 1,
    batting: 'away',
    pitcherId: 'relief',
    catcherId: 'c',
    kind,
    charge,
    actions: [{ type: 'advance', runnerId: 'r', from, to }],
    defense: [],
  };
}

it('charges an inherited runner scoring on wild pitches to the starter and the wild pitches to the reliever', () => {
  const { scorer, starter } = setup();
  scorer.recordIncident(
    event('wildPitch', 'wildPitch', 1, 2),
    ['r', null, null],
    [null, 'r', null],
    [],
  );
  scorer.recordIncident(
    event('wildPitch', 'wildPitch', 2, 3),
    [null, 'r', null],
    [null, null, 'r'],
    [],
  );
  scorer.recordIncident(
    event('wildPitch', 'wildPitch', 3, 4),
    [null, null, 'r'],
    [null, null, null],
    ['r'],
  );
  expect(scorer.snapshot('home')).toMatchObject([
    { playerId: starter, runs: 1, details: { earnedRuns: 1 } },
    { playerId: 'relief', runs: 0, details: { earnedRuns: 0, wildPitches: 3 } },
  ]);
});

it('keeps a passed-ball-only run unearned and credits pickoff outs and balks', () => {
  const { scorer } = setup();
  scorer.recordIncident(
    event('passedBall', 'passedBall', 1, 4),
    ['r', null, null],
    [null, null, null],
    ['r'],
  );
  expect(scorer.snapshot('home')[0]).toMatchObject({ runs: 1, details: { earnedRuns: 0 } });
  const balk: IncidentDetail = {
    inning: 1,
    batting: 'away',
    pitcherId: 'relief',
    kind: 'balk',
    charge: 'balk',
    actions: [],
    defense: [],
  };
  scorer.recordIncident(balk, [null, null, null], [null, null, null], []);
  expect(scorer.snapshot('home')[1].details.balks).toBe(1);
});

it('credits pickoff outs without counting a pitch or batter faced', () => {
  const { scorer } = setup();
  const pickoff: IncidentDetail = {
    inning: 1,
    batting: 'away',
    pitcherId: 'relief',
    kind: 'pickoff',
    actions: [{ type: 'out', runnerId: 'r', from: 1, at: 1 }],
    defense: [],
  };
  scorer.recordIncident(pickoff, ['r', null, null], [null, null, null], []);
  expect(scorer.snapshot('home')[1]).toMatchObject({
    outs: 1,
    pitches: 0,
    details: { pickoffs: 1, battersFaced: 0 },
  });
});
