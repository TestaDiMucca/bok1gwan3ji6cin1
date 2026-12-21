import { expect, it, vi } from 'vitest';
import { standardV22 } from '#data/simulation/profiles/slice1/standard-v22';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame } from '#simulation/game';
import { createPlayback, type FrozenGame } from '#server/baseball/simulation/games/playback';
import * as scoreGame from '#simulation/scoring/score-game';

function gameInputs(safe: boolean, failure: 'wildPitch' | 'passedBall'): FrozenGame {
  const v3 = standardV22.v3;
  const tuning = {
    ...standardV22,
    v3: {
      ...v3,
      uncaughtThirdRace: { ...v3.uncaughtThirdRace, runnerFirstSeconds: safe ? 0.1 : 10 },
      incidents: {
        ...v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: Number(failure === 'wildPitch'),
        passedBall: Number(failure === 'passedBall'),
        maxProbability: 1,
        looseAdvance: 0,
        looseExtraBase: 0,
        looseThrownOut: 0,
      },
    },
  };
  return {
    fixture: { ...exhibitionFixture, seed: 2009 },
    pitchers: exhibitionPitching,
    tuning,
    engine: 9,
  };
}

function frames(safe: boolean, failure: 'wildPitch' | 'passedBall') {
  const { fixture, pitchers, tuning, engine } = gameInputs(safe, failure);
  return [...playGame(fixture, pitchers, tuning, engine)];
}

it.each(['wildPitch', 'passedBall'] as const)('records timed %s reaches and outs', (failure) => {
  for (const safe of [true, false]) {
    const game = frames(safe, failure);
    const index = game.findIndex(
      ({ event }) =>
        event.incident?.uncaughtThirdTiming?.race &&
        event.play?.uncaughtThirdStrike?.batterReached === safe,
    );
    expect(index).toBeGreaterThan(0);
    const { event, boxScore } = game[index];
    const play = event.play!;
    expect(play).toMatchObject({ outcome: 'strikeout', outsRecorded: Number(!safe) });
    expect(play.uncaughtThirdStrike?.charge).toBe(safe ? failure : undefined);
    expect(event.incident?.uncaughtThirdTiming).toBeDefined();
    expect(event.incident?.uncaughtThirdFailure).toBe(failure);
    if (!safe) expect(play.defense.map(({ fielder }) => fielder)).toEqual(['C', '1B']);
    const line = boxScore[event.batting].batting.find(
      ({ playerId }) => playerId === play.batterId,
    )!;
    const previous = game[index - 1].boxScore[event.batting].batting.find(
      ({ playerId }) => playerId === play.batterId,
    );
    expect(line.strikeouts).toBe((previous?.strikeouts ?? 0) + 1);
    expect(frames(safe, failure)).toEqual(game);
  }
});

it('retires the batter automatically with first occupied before two outs', () => {
  const game = frames(true, 'passedBall');
  const index = game.findIndex(
    ({ event }, i) =>
      i > 0 &&
      event.incident?.uncaughtThirdFailure === 'passedBall' &&
      game[i - 1].position.outs < 2 &&
      Boolean(game[i - 1].position.bases[0]),
  );
  expect(index).toBeGreaterThan(0);
  const { event } = game[index];
  expect(event.play?.uncaughtThirdStrike?.batterReached).toBe(false);
  expect(event.play?.defense.map(({ fielder }) => fielder)).toEqual(['C']);
  expect(event.incident?.uncaughtThirdTiming?.race).toBeUndefined();
});

it('forces occupied bases when a batter reaches with two outs', () => {
  const game = frames(true, 'wildPitch');
  const index = game.findIndex(
    ({ event }, i) =>
      i > 0 &&
      event.incident?.uncaughtThirdTiming &&
      event.play?.uncaughtThirdStrike?.batterReached &&
      game[i - 1].position.outs === 2 &&
      game[i - 1].position.bases[0],
  );
  expect(index).toBeGreaterThan(0);
  const before = game[index - 1].position.bases;
  const actions = game[index].event.incident!.actions;
  for (let i = 0; i < 3 && before[i]; i++)
    expect(actions).toContainEqual({
      type: 'advance',
      runnerId: before[i],
      from: i + 1,
      to: i + 2,
    });
});

it('restores a frozen game across an uncaught third strike', () => {
  const inputs = gameInputs(true, 'wildPitch');
  const live = createPlayback(inputs);
  let pitches = 0;
  let event;
  do {
    event = live.advance();
    pitches++;
  } while (!event?.incident?.uncaughtThirdTiming?.race && live.snapshot().status !== 'final');
  expect(event?.incident?.uncaughtThirdTiming?.race).toBeDefined();
  const restored = createPlayback(JSON.parse(JSON.stringify(inputs)) as FrozenGame);
  for (let i = 0; i < pitches; i++) restored.advance();
  expect(restored.snapshot()).toEqual(live.snapshot());
  for (let i = 0; i < 10 && live.snapshot().status !== 'final'; i++)
    expect(restored.advance()).toEqual(live.advance());
});

it('checks clean-inning eligibility before forcing runners on a reconstructed wild pitch', () => {
  const createScorecard = scoreGame.createScorecard;
  let checked = false;
  const spy = vi.spyOn(scoreGame, 'createScorecard').mockImplementation((...args) => {
    const card = createScorecard(...args);
    return {
      ...card,
      record(play, context, pitcherId) {
        if (
          !checked &&
          context &&
          play.uncaughtThirdStrike?.batterReached &&
          play.uncaughtThirdStrike.charge === 'wildPitch'
        ) {
          checked = true;
          const firstOccupied = ['clean-runner', null, null] as const;
          expect(context.reconstruct(firstOccupied, 0)).toMatchObject({
            bases: firstOccupied,
            outsRecorded: 1,
          });
          expect(context.reconstruct(firstOccupied, 2)).toMatchObject({
            bases: [play.batterId, 'clean-runner', null],
            outsRecorded: 0,
          });
        }
        return card.record(play, context, pitcherId);
      },
    };
  });
  try {
    frames(true, 'wildPitch');
    expect(checked).toBe(true);
  } finally {
    spy.mockRestore();
  }
});
