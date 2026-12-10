import type { SimulationTuning } from '#simulation/models/tuning';
import { standardV8 } from '../standard-v8.ts';
import { contactPhysics, forceRace, pitchMatchup } from './matchup-tuning.ts';
import { additionalTagUps } from './play-tuning.ts';

/** Controls game probabilities and outcomes for games frozen to this profile. */
export const standardV9 = {
  ...standardV8,
  differentiation: { modifiers: true, quirks: true },
  advanced: { ...standardV8.advanced!, triplePlay: 0.004 },
  v3: {
    ...standardV8.v3!,
    additionalTagUps,
    pitchMatchup,
    contactPhysics,
    forceRace,
    extendedQuirks: {
      superUtilityFieldingPenalty: 0.08,
      velocityBoost: 4,
      velocityCap: 104,
      finesseVelocity: 4,
      finesseWeakContact: 0.15,
      finesseExitSpeed: 3,
      hermitMatchup: 0.06,
      heroBoost: 0.02,
      coachChance: 0.16,
      coachMagnitude: 0.08,
      partyInjuryChance: 0.004,
      errorIncrease: 0.5,
      throwErrorChance: 0.005,
    },
    caughtFoulRate: 0.005,
    infieldFly: { dropChance: 0.03 },
  },
} satisfies SimulationTuning;
