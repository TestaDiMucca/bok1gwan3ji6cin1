import { standardLineupPolicy } from '#data/simulation/lineup-policy';
import { standardInjuries } from '#data/simulation/standard-injuries';
import { standardV5 } from './standard-v5.ts';

export const standardV6 = {
  ...standardV5,
  injuries: standardInjuries,
  lineup: standardLineupPolicy,
};
