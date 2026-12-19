import { expect, it } from 'vitest';
import { standardV22 } from '#data/simulation/profiles/slice1/standard-v22';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { createPlayback, type FrozenGame } from './playback.ts';

it('replays a frozen timed steal and resumes to the same final result', () => {
  const v3 = standardV22.v3;
  const frozen: FrozenGame = {
    fixture: { ...exhibitionFixture, seed: 2009 },
    pitchers: exhibitionPitching,
    engine: 9,
    tuningProfile: 'standard-v22',
    tuning: {
      ...standardV22,
      v3: {
        ...v3,
        stealSecond: { ...v3.stealSecond, attempt: 1 },
        stealThird: { ...v3.stealThird, attempt: 1 },
        incidents: { ...v3.incidents, wildPitch: 0, passedBall: 0 },
      },
    },
  };
  const live = createPlayback(frozen);
  let cursor = 0;
  let timed = false;
  while (live.snapshot().status === 'playing' && !timed) {
    timed = Boolean(live.advance()?.runnerPlay?.timing);
    cursor++;
  }
  expect(timed).toBe(true);
  const recovered = createPlayback(JSON.parse(JSON.stringify(frozen)) as FrozenGame);
  for (let index = 0; index < cursor; index++) recovered.advance();
  expect(recovered.snapshot()).toEqual(live.snapshot());
  while (live.snapshot().status === 'playing') {
    expect(recovered.advance()).toEqual(live.advance());
  }
  expect(recovered.snapshot()).toEqual(live.snapshot());
});
