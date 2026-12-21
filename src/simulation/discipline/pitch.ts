import type { FrozenDiscipline } from '#models/discipline';
import type { BattingSide } from '#models/game-result';
import type { pitchContext } from '#simulation/differentiation/pitch-context';
import type { BatterTuning } from '#simulation/models/tuning';
import { tacticAdjustment } from './tactics.ts';

const rating = (value: number) => Math.max(-1, Math.min(1, value));

export function disciplinePitch(
  context: ReturnType<typeof pitchContext>,
  frozen: FrozenDiscipline | undefined,
  seed: number,
  sequence: number,
  appearance: number,
  side: BattingSide,
  coordinatorPresent = true,
) {
  const adjustment = tacticAdjustment(
    frozen,
    seed,
    sequence,
    appearance,
    side,
    context.batter.id,
    context.pitcher.id,
    coordinatorPresent,
  );
  const { recognition, movement, stamina, contact, power, uses } = adjustment;
  if (!uses.length) return { context, uses };
  const batter = {
    ...context.batter,
    battingProfile: {
      ...context.batter.battingProfile,
      contact: rating((context.batter.battingProfile?.contact ?? 0) + contact),
      power: rating((context.batter.battingProfile?.power ?? 0) + power),
    },
  };
  const pitcher = {
    ...context.pitcher,
    pitchingProfile: {
      ...context.pitcher.pitchingProfile,
      // Sustained stamina preserves the pitcher's effectiveness during the outing.
      stamina: rating((context.pitcher.pitchingProfile?.stamina ?? 0) + stamina),
      whiff: rating(
        (context.pitcher.pitchingProfile?.whiff ?? 0) +
          Math.min(frozen?.policy.cap ?? 0, movement + stamina * 0.3),
      ),
    },
  };
  return {
    uses,
    context: {
      ...context,
      batter,
      pitcher,
      batting: (tuning: BatterTuning) => {
        const base = context.batting(tuning);
        return {
          ...base,
          zoneSwingRate: base.zoneSwingRate + recognition * 0.12,
          chaseSwingRate: base.chaseSwingRate - recognition * 0.2,
        };
      },
    },
  };
}
