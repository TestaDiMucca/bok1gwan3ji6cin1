import { standardV27 } from './standard-v27.ts';
import type { SimulationTuning } from '#simulation/models/tuning';

export const standardV28 = {
  ...standardV27,
  v3: {
    ...standardV27.v3,
    arsenalJudgment: {
      // Reduce hard-pitch weight by up to this share on later trips.
      laterMix: 0.12,
      // Reduce strike intent by up to twelve percentage points around a threat.
      aroundStrike: 0.12,
      // Require a clear projected advantage over the next hitter.
      threatAdvantage: 0.08,
      // Keep runner and delivery effects within this share of the attempt rate.
      pickoffScale: 0.4,
      // Full reduced effort can remove up to fifteen mph.
      effortMph: 15,
    },
    pitchSelection: {
      ...standardV27.v3.pitchSelection!,
      // A top-quality pitch reduces contact by up to four percentage points.
      qualityContact: 0.04,
      // Keep usage as the main selection weight.
      qualityMix: 0.08,
      // Slightly reduce immediate repeats when other pitches are available.
      repeatMix: 0.08,
    },
    incidents: {
      ...standardV27.v3.incidents,
      pickoffJudgment: 0.4,
    },
  },
  staff: { ...standardV27.staff, arsenalJudgment: true },
} satisfies SimulationTuning;
