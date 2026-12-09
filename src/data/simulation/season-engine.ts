import { leagueTuningProfiles, type LeagueTuningId } from './league-tuning.ts';

export const currentSeasonEngine = {
  engine: 7,
  scorerVersion: 3,
  tuningProfile: 'standard-v8',
} as const;

export function tuningForNewGame(engine: number, published: string): LeagueTuningId {
  if (!Object.hasOwn(leagueTuningProfiles, published))
    throw new Error('Unknown league tuning profile.');
  // Apply compatible profile releases at game freeze. Started games load their stored inputs.
  if (
    engine === currentSeasonEngine.engine &&
    ['standard-v5', 'standard-v6', 'standard-v7'].includes(published)
  )
    return currentSeasonEngine.tuningProfile;
  return published as LeagueTuningId;
}
