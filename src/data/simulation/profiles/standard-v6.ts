import { standardLineupPolicy } from '#data/simulation/lineup-policy';
import { standardInjuries } from '#data/simulation/standard-injuries';
import { standardV5 } from './standard-v5.ts';

/** Controls game probabilities and outcomes for games frozen to this profile. */
export const standardV6 = {
  ...standardV5,
  injuries: standardInjuries,
  lineup: standardLineupPolicy,
};
