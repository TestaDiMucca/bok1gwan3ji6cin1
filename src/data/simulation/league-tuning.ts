import { standardV28 } from '#data/simulation/profiles/slice1/standard-v28';
import { standardV14 } from '#data/simulation/profiles/slice1/standard-v14';
import { standardV18 } from '#data/simulation/profiles/slice1/standard-v18';
import { standardV19 } from '#data/simulation/profiles/slice1/standard-v19';
import { standardV20 } from '#data/simulation/profiles/slice1/standard-v20';
import { standardV21 } from '#data/simulation/profiles/slice1/standard-v21';
import { standardV22 } from '#data/simulation/profiles/slice1/standard-v22';
import { standardV23 } from '#data/simulation/profiles/slice1/standard-v23';
import { standardV26 } from '#data/simulation/profiles/slice1/standard-v26';
import { standardV27 } from '#data/simulation/profiles/slice1/standard-v27';
import { standardV25 } from '#data/simulation/profiles/slice1/standard-v25';
import { standardV24 } from '#data/simulation/profiles/slice1/standard-v24';
import { standardV15 } from '#data/simulation/profiles/slice1/standard-v15';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import {
  standardV17,
  pitchStudyA,
  pitchStudyB,
  pitchStudyC,
} from '#data/simulation/profiles/slice1/standard-v17';
import { standardV13 } from '#data/simulation/profiles/slice1/standard-v13';
import { differentiationV1 } from '#data/simulation/profiles/differentiation-v1';
import { standardV1 } from '#data/simulation/profiles/standard-v1';
import { standardV2 } from '#data/simulation/profiles/standard-v2';
import { standardV3 } from '#data/simulation/profiles/standard-v3';
import { standardV4 } from '#data/simulation/profiles/standard-v4';
import { standardV5 } from '#data/simulation/profiles/standard-v5';
import { standardV6 } from '#data/simulation/profiles/standard-v6';
import { standardV7 } from '#data/simulation/profiles/standard-v7';
import { standardV10 } from '#data/simulation/profiles/slice1/standard-v10';
import { standardV11 } from '#data/simulation/profiles/slice1/standard-v11';
import { standardV12 } from '#data/simulation/profiles/slice1/standard-v12';
import { standardV9 } from '#data/simulation/profiles/slice1/standard-v9';
import { standardV8 } from '#data/simulation/profiles/standard-v8';

// Maps frozen profile IDs to the gameplay settings used by those profiles.
export const leagueTuningProfiles = {
  'differentiation-v1': differentiationV1,
  'standard-v1': standardV1,
  'standard-v2': standardV2,
  'standard-v3': standardV3,
  'standard-v4': standardV4,
  'standard-v5': standardV5,
  'standard-v6': standardV6,
  'standard-v7': standardV7,
  'standard-v8': standardV8,
  'standard-v9': standardV9,
  'standard-v10': standardV10,
  'standard-v11': standardV11,
  'standard-v12': standardV12,
  'standard-v13': standardV13,
  'standard-v14': standardV14,
  'standard-v15': standardV15,
  'standard-v16': standardV16,
  'standard-v17': standardV17,
  'standard-v18': standardV18,
  'standard-v19': standardV19,
  'standard-v20': standardV20,
  'standard-v21': standardV21,
  'standard-v22': standardV22,
  'standard-v23': standardV23,
  'standard-v24': standardV24,
  'standard-v25': standardV25,
  'standard-v26': standardV26,
  'standard-v27': standardV27,
  'standard-v28': standardV28,
  'pitch-study-a': pitchStudyA,
  'pitch-study-b': pitchStudyB,
  'pitch-study-c': pitchStudyC,
} as const;
export type LeagueTuningId = keyof typeof leagueTuningProfiles;
