import { standardV22 } from './standard-v22.ts';
import type { SimulationTuning } from '#simulation/models/tuning';

export const standardV23 = {
  ...standardV22,
  discipline: true,
  v3: {
    ...standardV22.v3,
    recordBallMotion: true,
    coordinatedAir: {
      // Brief juggles delay secure possession while runners may leave at first touch.
      juggleChance: 0.015,
      juggleMs: 160,
      // Early departures are rare and only a timely appeal can retire the runner.
      earlyDepartureChance: 0.004,
      appealChance: 0.65,
      // A tag needs this much time after the receiving fielder gets the ball.
      tagMs: 120,
      // Caught fouls use this contact-to-touch time when range timing is unavailable.
      foulTouchMs: 1200,
      // Few runners advance on a dropped infield fly with no force in effect.
      droppedInfieldAdvance: 0.025,
      // A batter occasionally obstructs the catcher during a steal attempt.
      batterInterferenceChance: 0.001,
      // A missed base is rare and only produces an out on a timely appeal.
      missedBaseChance: 0.0005,
    },
  },
} satisfies SimulationTuning;
