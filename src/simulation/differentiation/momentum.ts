import type { GamePitcher, LineupPlayer } from '#models/exhibition';
import { quirkStrength } from './quirks.ts';

export interface MomentumTuning {
  readonly hitContact: number;
  readonly shutoutCommand: number;
}

function bonus(value: number, strength: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) * strength : 0;
}

function increase(value: number | undefined, amount: number) {
  return Math.max(-1, Math.min(1, (value ?? 0) + amount));
}

export function momentumBatter(player: LineupPlayer, tuning?: MomentumTuning): LineupPlayer {
  const amount =
    tuning && player.momentum?.battingHit === true
      ? bonus(tuning.hitContact, quirkStrength(player, 'momentum'))
      : 0;
  if (!amount) return player;
  return {
    ...player,
    battingProfile: {
      ...player.battingProfile,
      contact: increase(player.battingProfile?.contact, amount),
    },
  };
}

export function momentumPitcher(player: GamePitcher, tuning?: MomentumTuning): GamePitcher {
  const amount =
    tuning && player.momentum?.pitchingShutout === true
      ? bonus(tuning.shutoutCommand, quirkStrength(player, 'momentum'))
      : 0;
  if (!amount) return player;
  return {
    ...player,
    pitchingProfile: {
      ...player.pitchingProfile,
      command: increase(player.pitchingProfile?.command, amount),
    },
  };
}
