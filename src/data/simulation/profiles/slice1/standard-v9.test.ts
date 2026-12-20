import { expect, it } from 'vitest';
import { currentSeasonEngine, tuningForNewGame } from '#data/simulation/season-engine';
import { standardV8 } from '../standard-v8.ts';
import { standardV9 } from './standard-v9.ts';
import { standardV10 } from './standard-v10.ts';

it('selects the new profile at game freeze and leaves old tuning untouched', () => {
  expect(currentSeasonEngine).toEqual({
    engine: 9,
    scorerVersion: 5,
    tuningProfile: 'standard-v23',
  });
  expect(tuningForNewGame(7, 'standard-v8')).toBe('standard-v9');
  expect(tuningForNewGame(7, 'standard-v9')).toBe('standard-v9');
  expect(tuningForNewGame(8, 'standard-v10')).toBe('standard-v10');
  expect(tuningForNewGame(9, 'standard-v11')).toBe('standard-v23');
  expect(standardV10.v3.incidents.uncaughtThirdEnabled).toBe(false);
  expect(tuningForNewGame(6, 'standard-v8')).toBe('standard-v8');
  expect(standardV8.advanced?.triplePlay).toBeUndefined();
  expect(standardV8.v3?.additionalTagUps).toBeUndefined();
  expect(standardV8.v3?.caughtFoulRate).toBeUndefined();
  expect(standardV8.v3?.infieldFly).toBeUndefined();
  expect(standardV8.v3?.pitchMatchup).toBeUndefined();
  expect(standardV8.v3?.contactPhysics).toBeUndefined();
  expect(standardV8.v3?.forceRace).toBeUndefined();
  expect(standardV9.advanced.triplePlay).toBeGreaterThan(0);
  expect(standardV9.v3.additionalTagUps.attempt).toBeGreaterThan(0);
  expect(standardV9.v3.pitchMatchup.velocityContactPerMph).toBeGreaterThan(0);
  expect(standardV9.v3.contactPhysics.distancePerMph).toBeGreaterThan(0);
  expect(standardV9.v3.forceRace.runnerMs).toBeGreaterThan(0);
});
