import { standardV1 } from './standard-v1.ts';
import { standardV2 } from './standard-v2.ts';
import { standardV3 } from './standard-v3.ts';

export const leagueTuningProfiles = { 'standard-v1': standardV1, 'standard-v2': standardV2, 'standard-v3': standardV3 } as const;
export type LeagueTuningId = keyof typeof leagueTuningProfiles;
