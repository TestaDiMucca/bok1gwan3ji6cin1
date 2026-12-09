import { standardV1 } from '#data/simulation/profiles/standard-v1';
import { standardV2 } from '#data/simulation/profiles/standard-v2';
import { standardV3 } from '#data/simulation/profiles/standard-v3';
import { standardV4 } from '#data/simulation/profiles/standard-v4';
import { standardV5 } from '#data/simulation/profiles/standard-v5';
import { standardV6 } from '#data/simulation/profiles/standard-v6';
import { standardV7 } from '#data/simulation/profiles/standard-v7';
import { standardV8 } from '#data/simulation/profiles/standard-v8';

export const leagueTuningProfiles = {
  'standard-v1': standardV1,
  'standard-v2': standardV2,
  'standard-v3': standardV3,
  'standard-v4': standardV4,
  'standard-v5': standardV5,
  'standard-v6': standardV6,
  'standard-v7': standardV7,
  'standard-v8': standardV8,
} as const;
export type LeagueTuningId = keyof typeof leagueTuningProfiles;
