import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type {
  BattingSide,
  GamePitchEvent,
  GamePosition,
  GameResult,
  PitchEvent,
  PitchingAppearance,
  PlateAppearanceEvent,
} from '#models/game-result';
import { createPitchingDecisionScorer } from './pitching-decisions.ts';
import { emptyPitching, emptyPitchingDetails } from './pitching-credits.ts';
import { createScorecard } from '#simulation/scoring/score-game';

const { away, home } = exhibitionFixture;
const awayStarter = away.startingPitcher.id;
const homeStarter = home.startingPitcher.id;
const pitch: PitchEvent = {
  kind: 'fastball',
  velocity: 90,
  x: 0,
  y: 0,
  outcome: 'inPlay',
  countBefore: { balls: 0, strikes: 0 },
};
const emptyBases = [null, null, null] as const;

function position(
  batting: BattingSide,
  inning: number,
  runs: GamePosition['runs'],
  bases: GamePosition['bases'] = emptyBases,
): GamePosition {
  return { batting, inning, runs, bases, batterId: 'batter', count: pitch.countBefore, outs: 0 };
}

function pitcher(playerId: string, outs: number, started = false, runs = 0): PitchingAppearance {
  return {
    ...emptyPitching(),
    playerId,
    outs,
    started,
    runs,
    details: { ...emptyPitchingDetails(), earnedRuns: runs },
  };
}

function result(
  awayStaff: readonly PitchingAppearance[],
  homeStaff: readonly PitchingAppearance[],
): GameResult {
  const score = createScorecard(exhibitionFixture).boxScore();
  return {
    away: { ...score.away, pitchingAppearances: awayStaff },
    home: { ...score.home, pitchingAppearances: homeStaff },
    plays: [],
  };
}

it('charges an inherited go-ahead run on a balk to the pitcher who put the runner on', () => {
  const scorer = createPitchingDecisionScorer(exhibitionFixture);
  const start = position('away', 1, { away: 0, home: 0 });
  const loaded = position('away', 1, { away: 0, home: 0 }, [null, null, 'runner']);
  scorer.record(
    {
      sequence: 1,
      batting: 'away',
      inning: 1,
      batterId: 'runner',
      pitcherId: homeStarter,
      pitch,
      play: {
        inning: 1,
        batting: 'away',
        batterId: 'runner',
        outcome: 'triple',
        outsRecorded: 0,
        scoredPlayerIds: [],
        pitches: [pitch],
        runners: [],
        defense: [],
      },
    },
    start,
    loaded,
  );
  scorer.record(
    {
      type: 'prePitch',
      sequence: 2,
      batting: 'away',
      inning: 1,
      batterId: 'next',
      pitcherId: 'relief',
      fielders: {
        P: 'relief',
        C: 'c',
        '1B': '1',
        '2B': '2',
        '3B': '3',
        SS: 's',
        LF: 'l',
        CF: 'f',
        RF: 'r',
      },
      incident: {
        kind: 'balk',
        charge: 'balk',
        inning: 1,
        batting: 'away',
        pitcherId: 'relief',
        actions: [{ type: 'advance', runnerId: 'runner', from: 3, to: 4 }],
        defense: [],
      },
    },
    loaded,
    { ...loaded, bases: emptyBases, runs: { away: 1, home: 0 } },
    1,
  );
  expect(
    scorer.decisions(
      result(
        [pitcher(awayStarter, 27, true)],
        [pitcher(homeStarter, 18, true), pitcher('relief', 3)],
      ),
    ),
  ).toMatchObject({ winningPitcherId: awayStarter, losingPitcherId: homeStarter });
});

it('tracks a walk followed by a wild-pitch run in the same event', () => {
  const scorer = createPitchingDecisionScorer(exhibitionFixture);
  const before = position('away', 1, { away: 0, home: 0 }, [null, null, 'runner']);
  scorer.record(
    {
      sequence: 1,
      batting: 'away',
      inning: 1,
      batterId: 'runner',
      pitcherId: homeStarter,
      pitch,
      play: {
        inning: 1,
        batting: 'away',
        batterId: 'runner',
        outcome: 'triple',
        outsRecorded: 0,
        scoredPlayerIds: [],
        pitches: [pitch],
        runners: [],
        defense: [],
      },
    },
    position('away', 1, { away: 0, home: 0 }),
    before,
  );
  const play: PlateAppearanceEvent = {
    inning: 1,
    batting: 'away',
    batterId: 'batter',
    outcome: 'walk',
    outsRecorded: 0,
    scoredPlayerIds: [],
    pitches: [pitch],
    runners: [{ playerId: 'batter', from: 0, to: 1, result: 'safe' }],
    defense: [],
  };
  scorer.record(
    {
      sequence: 2,
      batting: 'away',
      inning: 1,
      batterId: 'batter',
      pitcherId: homeStarter,
      pitch,
      play,
      incident: {
        kind: 'wildPitch',
        charge: 'wildPitch',
        inning: 1,
        batting: 'away',
        pitcherId: homeStarter,
        actions: [{ type: 'advance', runnerId: 'runner', from: 3, to: 4 }],
        defense: [],
      },
    },
    before,
    { ...before, bases: ['batter', null, null], runs: { away: 1, home: 0 } },
    1,
  );
  expect(
    scorer.decisions(result([pitcher(awayStarter, 27, true)], [pitcher(homeStarter, 27, true)])),
  ).toMatchObject({ winningPitcherId: awayStarter, losingPitcherId: homeStarter });
});

function scenario(automaticRunner = false) {
  const scorer = createPitchingDecisionScorer({
    ...exhibitionFixture,
    rules: { ...exhibitionFixture.rules, automaticRunner },
  });
  let sequence = 0;
  function play(
    pitcherId: string,
    before: GamePosition,
    after = before,
    action?: Pick<PlateAppearanceEvent, 'outcome' | 'scoredPlayerIds' | 'batterId'>,
    substitutions?: GamePitchEvent['substitutions'],
    earnedRunsOnPlay?: number,
  ) {
    const { batting, inning } = before;
    const event: GamePitchEvent = {
      sequence: ++sequence,
      batting,
      inning,
      pitcherId,
      pitch,
      batterId: action?.batterId ?? 'batter',
      ...(action && {
        play: {
          batting,
          inning,
          ...action,
          outsRecorded: 0,
          pitches: [pitch],
          runners: [],
          defense: [],
        },
      }),
      ...(substitutions && { substitutions }),
    };
    scorer.record(event, before, after, earnedRunsOnPlay);
  }

  return { play, decisions: scorer.decisions };
}

it('credits the permanent lead, including a hold and loss for the same reliever on inherited runs', () => {
  const scoring = scenario();
  const tied = position('home', 1, { home: 0, away: 0 });
  scoring.play(
    awayStarter,
    tied,
    { ...tied, runs: { home: 1, away: 0 } },
    { outcome: 'homeRun', scoredPlayerIds: ['first-homer'], batterId: 'first-homer' },
  );

  const behind = position('away', 7, { home: 1, away: 0 });
  const oneOn = { ...behind, bases: ['first-runner', null, null] as const };
  const twoOn = { ...behind, bases: ['second-runner', 'first-runner', null] as const };
  scoring.play('setup', behind, oneOn, {
    outcome: 'single',
    scoredPlayerIds: [],
    batterId: 'first-runner',
  });
  scoring.play('setup', oneOn, twoOn, {
    outcome: 'single',
    scoredPlayerIds: [],
    batterId: 'second-runner',
  });
  scoring.play(
    'closer',
    twoOn,
    { ...behind, runs: { home: 1, away: 3 } },
    {
      outcome: 'homeRun',
      scoredPlayerIds: ['first-runner', 'second-runner', 'go-ahead-homer'],
      batterId: 'go-ahead-homer',
    },
  );

  const final = result(
    [pitcher(awayStarter, 27, true)],
    [pitcher(homeStarter, 18, true), pitcher('setup', 1), pitcher('closer', 8)],
  );
  expect(scoring.decisions(final)).toEqual({
    winningPitcherId: awayStarter,
    losingPitcherId: 'setup',
    holdPitcherIds: ['setup'],
  });
});

it('awards the win to the most effective relief pitcher when the starter is short of five innings', () => {
  const scoring = scenario();
  const tied = position('away', 1, { away: 0, home: 0 });
  scoring.play(
    homeStarter,
    tied,
    { ...tied, runs: { away: 1, home: 0 } },
    { outcome: 'homeRun', scoredPlayerIds: ['batter'], batterId: 'batter' },
  );
  scoring.play('early-relief', position('home', 5, { away: 2, home: 0 }));
  scoring.play('middle-relief', position('home', 6, { away: 2, home: 1 }));
  scoring.play('finisher', position('home', 9, { away: 2, home: 1 }));

  const final = result(
    [
      pitcher(awayStarter, 12, true),
      pitcher('early-relief', 3, false, 1),
      pitcher('middle-relief', 9),
      pitcher('finisher', 3),
    ],
    [pitcher(homeStarter, 27, true)],
  );
  expect(scoring.decisions(final)).toEqual({
    winningPitcherId: 'middle-relief',
    losingPitcherId: homeStarter,
    holdPitcherIds: ['early-relief'],
    savePitcherId: 'finisher',
  });
});

it('charges a pinch runner who replaces the automatic runner to the pitcher who starts the half', () => {
  const scoring = scenario(true);
  scoring.play(awayStarter, position('home', 9, { away: 0, home: 0 }));
  const tied = position('away', 10, { away: 0, home: 0 }, [null, 'placed-runner', null]);
  const scored = position('away', 10, { away: 1, home: 0 }, [null, 'batter', null]);
  scoring.play(
    'new-arm',
    tied,
    scored,
    { outcome: 'double', scoredPlayerIds: ['pinch-runner'], batterId: 'batter' },
    [
      {
        team: 'away',
        outgoingId: 'placed-runner',
        incomingId: 'pinch-runner',
        reason: 'pinchRun',
        position: 'PR',
      },
    ],
  );
  scoring.play(
    'finisher',
    position('home', 10, { away: 1, home: 0 }, [null, 'placed-runner', null]),
  );

  const final = result(
    [pitcher(awayStarter, 27, true), pitcher('finisher', 3)],
    [pitcher(homeStarter, 27, true), pitcher('new-arm', 3)],
  );
  expect(scoring.decisions(final)).toEqual({
    winningPitcherId: awayStarter,
    losingPitcherId: 'new-arm',
    holdPitcherIds: [],
    savePitcherId: 'finisher',
  });
});

it('passes over a brief relief outing when two inherited earned runs scored during it', () => {
  const scoring = scenario();
  const ahead = position('home', 8, { away: 1, home: 0 });
  const oneOn = { ...ahead, bases: ['first-runner', null, null] as const };
  const twoOn = { ...ahead, bases: ['second-runner', 'first-runner', null] as const };
  scoring.play(awayStarter, ahead, oneOn, {
    outcome: 'single',
    scoredPlayerIds: [],
    batterId: 'first-runner',
  });
  scoring.play(awayStarter, oneOn, twoOn, {
    outcome: 'single',
    scoredPlayerIds: [],
    batterId: 'second-runner',
  });
  const behind = { ...ahead, runs: { away: 1, home: 2 }, bases: [null, 'batter', null] as const };
  scoring.play(
    'brief',
    twoOn,
    behind,
    { outcome: 'double', scoredPlayerIds: ['first-runner', 'second-runner'], batterId: 'batter' },
    undefined,
    2,
  );

  const awayBehind = position('away', 9, { away: 1, home: 2 });
  const tied = { ...awayBehind, runs: { away: 2, home: 2 } };
  scoring.play(homeStarter, awayBehind, tied, {
    outcome: 'homeRun',
    scoredPlayerIds: ['batter'],
    batterId: 'batter',
  });
  scoring.play(
    homeStarter,
    tied,
    { ...tied, runs: { away: 3, home: 2 } },
    { outcome: 'homeRun', scoredPlayerIds: ['batter'], batterId: 'batter' },
  );
  scoring.play('finisher', position('home', 9, { away: 3, home: 2 }));

  const final = result(
    [pitcher(awayStarter, 22, true, 2), pitcher('brief', 2), pitcher('finisher', 3)],
    [pitcher(homeStarter, 27, true)],
  );
  expect(scoring.decisions(final)).toEqual({
    winningPitcherId: 'finisher',
    losingPitcherId: homeStarter,
    holdPitcherIds: [],
  });
});

it.each([
  [3, ['runner', null, null], 1, true],
  [3, emptyBases, 1, false],
  [3, emptyBases, 3, true],
  [5, [null, null, null], 9, true],
  [1, emptyBases, 0, false],
] as const)(
  'scores a save with entry lead %s, occupied bases %j, and %s outs',
  (entryLead, bases, outs, saved) => {
    const scoring = scenario();
    const tied = position('away', 1, { away: 0, home: 0 });
    scoring.play(
      homeStarter,
      tied,
      { ...tied, runs: { away: 1, home: 0 } },
      { outcome: 'homeRun', scoredPlayerIds: ['batter'], batterId: 'batter' },
    );
    scoring.play(awayStarter, position('home', 6, { away: 1, home: 0 }));
    scoring.play('finisher', position('home', 9, { away: entryLead, home: 0 }, bases));
    const final = result(
      [pitcher(awayStarter, 27 - outs, true), pitcher('finisher', outs)],
      [pitcher(homeStarter, 27, true)],
    );
    expect(scoring.decisions(final)?.savePitcherId).toBe(saved ? 'finisher' : undefined);
  },
);

it('charges the losing run from a retained inherited-count walk to its credited pitcher', () => {
  const scorer = createPitchingDecisionScorer(exhibitionFixture);
  const start = position('away', 1, { away: 0, home: 0 });
  const walked = position('away', 1, { away: 0, home: 0 }, ['runner', null, null]);
  scorer.record(
    {
      sequence: 1,
      batting: 'away',
      inning: 1,
      batterId: 'runner',
      pitcherId: 'relief',
      pitch: { ...pitch, outcome: 'ball' },
      play: {
        inning: 1,
        batting: 'away',
        batterId: 'runner',
        outcome: 'walk',
        outsRecorded: 0,
        scoredPlayerIds: [],
        pitches: [],
        runners: [],
        defense: [],
      },
    },
    start,
    walked,
    0,
    homeStarter,
  );
  const after = position('away', 1, { away: 1, home: 0 }, [null, 'next', null]);
  scorer.record(
    {
      sequence: 2,
      batting: 'away',
      inning: 1,
      batterId: 'next',
      pitcherId: 'relief',
      pitch,
      play: {
        inning: 1,
        batting: 'away',
        batterId: 'next',
        outcome: 'double',
        outsRecorded: 0,
        scoredPlayerIds: ['runner'],
        pitches: [],
        runners: [],
        defense: [],
      },
    },
    walked,
    after,
    1,
  );
  const final = result(
    [pitcher(awayStarter, 27, true)],
    [pitcher(homeStarter, 0, true, 1), pitcher('relief', 27)],
  );
  const decisions = scorer.decisions({ ...final, away: { ...final.away, runs: 1 } });
  expect(decisions?.losingPitcherId).toBe(homeStarter);
});
