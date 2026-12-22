import { leagueTuningProfiles, type LeagueTuningId } from './league-tuning.ts';

// Selects the engine, scorer, and profile frozen into new seasons.
export const currentSeasonEngine = {
  engine: 9,
  scorerVersion: 5,
  tuningProfile: 'standard-v28',
} as const;

/** Selects an engine which determines the tuning profile for new games. */
export function tuningForNewGame(engine: number, published: string): LeagueTuningId {
  if (!Object.hasOwn(leagueTuningProfiles, published))
    throw new Error('Unknown league tuning profile.');
  if (
    engine === 9 &&
    ['standard-v24', 'standard-v25', 'standard-v26', 'standard-v27'].includes(published)
  )
    return 'standard-v28';
  // Apply compatible profile releases at game freeze. Started games load their stored inputs.
  if (
    engine === 7 &&
    ['standard-v5', 'standard-v6', 'standard-v7', 'standard-v8'].includes(published)
  )
    return 'standard-v9';
  if (
    engine === 9 &&
    [
      'standard-v11',
      'standard-v12',
      'standard-v13',
      'standard-v14',
      'standard-v15',
      'standard-v16',
    ].includes(published)
  )
    return 'standard-v28';
  if (
    engine === 9 &&
    [
      'standard-v17',
      'standard-v18',
      'standard-v19',
      'standard-v20',
      'standard-v21',
      'standard-v22',
    ].includes(published)
  )
    return 'standard-v28';
  return published as LeagueTuningId;
}
