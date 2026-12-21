import { expect, it } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { standardV10 } from '#data/simulation/profiles/slice1/standard-v10';
import { playGame } from '#simulation/game';
import { createPlayback } from '#server/baseball/simulation/games/playback';

it('emits pre-pitch incidents without adding pitches and replays the same frames', () => {
  const fixture = {
    ...exhibitionFixture,
    rules: { ...exhibitionFixture.rules, disengagementLimit: 2 },
  };
  const tuning = {
    ...standardV10,
    v3: { ...standardV10.v3, incidents: { ...standardV10.v3.incidents, pickoffAttempt: 0.3 } },
  };
  const frames = [...playGame(fixture, exhibitionPitching, tuning, 8)];
  const index = frames.findIndex(({ event }) => 'type' in event && event.type === 'prePitch');
  expect(index).toBeGreaterThan(0);
  expect(frames[index].event.pitch).toBeUndefined();
  const previous = frames[index - 1],
    current = frames[index];
  expect(current.boxScore.away.pitching.pitches + current.boxScore.home.pitching.pitches).toBe(
    previous.boxScore.away.pitching.pitches + previous.boxScore.home.pitching.pitches,
  );
  const frozen = {
    fixture,
    pitchers: exhibitionPitching,
    tuning,
    engine: 8 as const,
    scorerVersion: 4 as const,
  };
  const one = createPlayback(frozen),
    two = createPlayback(frozen);
  for (let i = 0; i <= index; i++) {
    expect(one.advance()).toEqual(two.advance());
  }
  expect(one.snapshot()).toEqual(two.snapshot());
});

it('records a live loose pitch with runner advances and charges it to the pitcher', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      incidents: {
        ...standardV10.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 0.5,
        passedBall: 0,
        maxProbability: 1,
      },
    },
  };
  const frames = [...playGame(exhibitionFixture, exhibitionPitching, tuning, 8)];
  const frame = frames.find(({ event }) => event.incident?.kind === 'wildPitch');
  expect(frame).toBeDefined();
  expect(frame!.event.pitch).toBeDefined();
  expect(frame!.event.incident?.actions.length).toBeGreaterThan(0);
  expect(
    frame!.boxScore.home.pitching.pitches + frame!.boxScore.away.pitching.pitches,
  ).toBeGreaterThan(0);
});

it('records an uncaught third strike without awarding an RBI or a phantom out', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      incidents: {
        ...standardV10.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 1,
        passedBall: 0,
        maxProbability: 1,
        uncaughtThirdEnabled: true,
        uncaughtThirdSafe: 1,
      },
    },
  };
  const frames = [...playGame(exhibitionFixture, exhibitionPitching, tuning, 8)];
  const frame = frames.find(({ event }) => event.play?.uncaughtThirdStrike?.batterReached);
  expect(frame).toBeDefined();
  expect(frame!.event.play).toMatchObject({ outcome: 'strikeout', outsRecorded: 0 });
  expect(frame!.event.incident).toMatchObject({
    kind: 'uncaughtThirdStrike',
    charge: 'wildPitch',
    batterReached: true,
  });
});

it('handles frequent mixed incidents without corrupting scored runners or final games', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      incidents: {
        ...standardV10.v3.incidents,
        pickoffAttempt: 0.1,
        wildPitch: 0.08,
        passedBall: 0.08,
        balk: 0.01,
        maxProbability: 1,
      },
    },
  };
  for (let seed = 1; seed <= 8; seed++) {
    const fixture = {
      ...exhibitionFixture,
      seed,
      rules: { ...exhibitionFixture.rules, automaticRunner: true, disengagementLimit: 2 },
    };
    const frames = [...playGame(fixture, exhibitionPitching, tuning, 8)];
    const final = frames.at(-1)!;
    expect(final.result).toBeDefined();
    for (const side of ['home', 'away'] as const) {
      const score = final.result![side];
      expect(score.runs).toBe(score.batting.reduce((sum, player) => sum + player.runs, 0));
      expect(score.pitchingAppearances!.reduce((sum, p) => sum + p.runs, 0)).toBe(
        final.result![side === 'home' ? 'away' : 'home'].runs,
      );
    }
  }
});

it('charges recorded passed balls to the active catcher', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      incidents: {
        ...standardV10.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 0,
        passedBall: 1,
        maxProbability: 1,
        uncaughtThirdSafe: 1,
        looseAdvance: 1,
      },
    },
  };
  const frames = [...playGame(exhibitionFixture, exhibitionPitching, tuning, 8)];
  const frame = frames.find(({ event }) => event.incident?.charge === 'passedBall');
  expect(frame).toBeDefined();
  const defense = frame!.event.batting === 'away' ? 'home' : 'away';
  const catcher = frame!.event.incident!.catcherId;
  expect(
    frame!.boxScore[defense].fielding?.find(
      ({ playerId, position }) => playerId === catcher && position === 'C',
    )?.passedBalls,
  ).toBeGreaterThan(0);
});

it.each(['wildPitch', 'passedBall'] as const)(
  'credits runner advances after an uncaught-third batter out as a fielder choice on %s',
  (kind) => {
    const tuning = {
      ...standardV10,
      v3: {
        ...standardV10.v3,
        incidents: {
          ...standardV10.v3.incidents,
          pickoffAttempt: 0,
          balk: 0,
          wildPitch: kind === 'wildPitch' ? 0.3 : 0,
          passedBall: kind === 'passedBall' ? 0.3 : 0,
          maxProbability: 1,
          uncaughtThirdEnabled: true,
          uncaughtThirdSafe: 0,
          looseAdvance: 1,
        },
      },
    };
    const frames = [...playGame({ ...exhibitionFixture, seed: 1 }, exhibitionPitching, tuning, 8)];
    const index = frames.findIndex(
      ({ event }) =>
        event.play?.uncaughtThirdStrike?.batterReached === false &&
        event.play.scoredPlayerIds.length > 0,
    );
    expect(index).toBeGreaterThan(0);
    const { event, boxScore } = frames[index];
    const previous = frames[index - 1].boxScore;
    const defense = event.batting === 'away' ? 'home' : 'away';
    expect(event.incident!.actions[0]).toMatchObject({ type: 'out', from: 0 });
    expect(event.incident!.charge).toBeUndefined();
    expect(event.play!.uncaughtThirdStrike!.charge).toBeUndefined();
    expect(boxScore[defense].pitching.outs).toBe(previous[defense].pitching.outs + 1);
    expect(boxScore[event.batting].runs).toBe(previous[event.batting].runs + 1);
    expect(boxScore[defense].details!.pitching.wildPitches ?? 0).toBe(
      previous[defense].details!.pitching.wildPitches ?? 0,
    );
    const passedBalls = (box: typeof boxScore) =>
      box[defense].fielding!.reduce((sum, line) => sum + (line.passedBalls ?? 0), 0);
    expect(passedBalls(boxScore)).toBe(passedBalls(previous));
  },
);
