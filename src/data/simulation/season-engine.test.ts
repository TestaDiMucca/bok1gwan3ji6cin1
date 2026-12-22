import { expect, it } from 'vitest';
import { leagueTuningProfiles } from './league-tuning.ts';
import { currentSeasonEngine, tuningForNewGame } from './season-engine.ts';
import { smallBallerTuning } from '#data/simulation/managers/personalities';
import type { SimulationTuning } from '#simulation/models/tuning';

it('selects the current profile for new games while preserving older profile definitions', () => {
  expect(currentSeasonEngine.tuningProfile).toBe('standard-v28');
  expect(tuningForNewGame(9, 'standard-v23')).toBe('standard-v23');
  expect(tuningForNewGame(9, 'standard-v25')).toBe('standard-v28');
  expect(tuningForNewGame(9, 'standard-v27')).toBe('standard-v28');
  expect(tuningForNewGame(9, 'standard-v27')).toBe('standard-v28');
  expect(tuningForNewGame(9, 'standard-v14')).toBe('standard-v28');
  expect('game' in leagueTuningProfiles['standard-v14'].managerStrategy).toBe(false);
  expect(leagueTuningProfiles['standard-v15'].managerStrategy?.game).toBeDefined();
  expect(
    leagueTuningProfiles['standard-v15'].advanced.advanceForcedRunnersOnGroundout,
  ).toBeUndefined();
  expect(leagueTuningProfiles['standard-v16'].advanced.advanceForcedRunnersOnGroundout).toBe(true);
  const old: SimulationTuning = leagueTuningProfiles['standard-v16'];
  expect(old.v3?.pitchSelection).toBeUndefined();
  expect(leagueTuningProfiles['standard-v17'].v3.pitchSelection?.version).toBe(1);
  expect(tuningForNewGame(9, 'standard-v15')).toBe('standard-v28');
  expect(tuningForNewGame(9, 'standard-v16')).toBe('standard-v28');
  expect(tuningForNewGame(9, 'standard-v17')).toBe('standard-v28');
  expect(tuningForNewGame(9, 'standard-v18')).toBe('standard-v28');
  expect(tuningForNewGame(9, 'standard-v19')).toBe('standard-v28');
  expect(tuningForNewGame(9, 'standard-v20')).toBe('standard-v28');
  expect(tuningForNewGame(9, 'standard-v21')).toBe('standard-v28');
  expect(leagueTuningProfiles['standard-v21'].v3.catcherRace).toBeUndefined();
  expect(leagueTuningProfiles['standard-v22'].v3.catcherRace).toBeDefined();
  expect(leagueTuningProfiles['standard-v18'].managerStrategy.form?.innings).toEqual([27, 45]);
});

it('gates Small baller tuning to standard-v16', () => {
  expect(leagueTuningProfiles['standard-v15'].managerQuirkTuning).toBeUndefined();
  expect(leagueTuningProfiles['standard-v16'].managerQuirkTuning).toEqual(smallBallerTuning);
});

it('enables Hothead for v16 without changing older profiles', () => {
  expect(leagueTuningProfiles['standard-v15'].v3?.hothead).toBeUndefined();
  expect(leagueTuningProfiles['standard-v16'].v3?.hothead).toEqual({
    edgeWidth: 0.1,
    chance: 0.1,
  });
});

it('gates park fielding and player momentum to v16', () => {
  const old: SimulationTuning = leagueTuningProfiles['standard-v15'];
  expect(leagueTuningProfiles['standard-v15'].v3?.range.parkFielding).toBeUndefined();
  expect(old.v3?.extendedQuirks?.momentum).toBeUndefined();
  expect(leagueTuningProfiles['standard-v16'].v3?.range.parkFielding).toBeDefined();
  expect(leagueTuningProfiles['standard-v16'].v3?.extendedQuirks?.momentum).toBeDefined();
});

it('gates relief-pitcher pinch-hit preferences to standard-v16', () => {
  expect(leagueTuningProfiles['standard-v15'].staff.substitutions?.nonDh).not.toHaveProperty(
    'reliefPinchHitPreference',
  );
  expect(
    leagueTuningProfiles['standard-v16'].staff.substitutions?.nonDh?.reliefPinchHitPreference,
  ).toBe(true);
});
