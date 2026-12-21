import { expect, it } from 'vitest';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { applyOverrides, parseOverrides } from './tuning.ts';

it('applies numeric changes to a copy and rejects invalid paths', () => {
  const original = leagueTuningProfiles['standard-v17'].batter.zoneContactRate;
  const changes = parseOverrides(['batter.zoneContactRate=0.82'], 'standard-v17');
  expect(applyOverrides('standard-v17', changes).batter.zoneContactRate).toBe(0.82);
  expect(leagueTuningProfiles['standard-v17'].batter.zoneContactRate).toBe(original);
  expect(() => parseOverrides(['batter.missing=1'], 'standard-v17')).toThrow();
  expect(() => parseOverrides(['v3.pitchSelection.version=2'], 'standard-v17')).toThrow();
  expect(() => parseOverrides(['batter.zoneContactRate=NaN'], 'standard-v17')).toThrow();
  expect(() =>
    parseOverrides(['batter.zoneContactRate=1', 'batter.zoneContactRate=2'], 'standard-v17'),
  ).toThrow();
});
