import { leagueTuningProfiles, type LeagueTuningId } from './league-tuning.ts';

export const currentSeasonEngine = {
  engine: 8,
  scorerVersion: 4,
  tuningProfile: 'standard-v10',
} as const;

export function tuningForNewGame(engine: number, published: string): LeagueTuningId {
  if (!Object.hasOwn(leagueTuningProfiles, published))
    throw new Error('Unknown league tuning profile.');
  // Apply compatible profile releases at game freeze. Started games load their stored inputs.
  if (
    engine === 7 &&
    ['standard-v5', 'standard-v6', 'standard-v7', 'standard-v8'].includes(published)
  )
    return 'standard-v9';
  return published as LeagueTuningId;
}
