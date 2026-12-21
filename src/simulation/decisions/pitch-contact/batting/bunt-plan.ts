import type { LineupPlayer } from '#models/exhibition';
import type { Count, Pitch } from '#models/game-result';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import type { GameState } from '#simulation/rules/game-flow';
import { boundedRating } from '../ratings.ts';

export type BuntPlan = 'swing' | 'sacrifice' | 'hit' | 'show';
export type BuntAction = 'swing' | 'sacrifice' | 'hit' | 'take';

export function chooseBuntPlan(
  state: GameState,
  count: Count,
  batter: LineupPlayer,
  tuning: NonNullable<V3Tuning['buntStrategy']>,
  attemptRate: number,
  sacrifice: boolean,
  hitRoll: number,
  showRoll: number,
): BuntPlan {
  const speed = boundedRating(batter.traits?.speed);
  const power = boundedRating(batter.battingProfile?.power);
  const hit = count.strikes < 2 && hitRoll < tuning.buntHitChance * Math.max(0, speed - power);
  const eligible = state.outs < 2 && !state.bases[2];
  if (eligible && showRoll < attemptRate * tuning.showChance) return 'show';
  if (hit && (!sacrifice || speed > power)) return 'hit';
  return sacrifice ? 'sacrifice' : 'swing';
}

/** A show is visible before the batter decides whether to pull back. */
export function finishBuntShow(
  pitch: Pitch,
  count: Count,
  batter: LineupPlayer,
  tuning: NonNullable<V3Tuning['buntStrategy']>,
  pullbackRoll: number,
  swingRoll: number,
  sacrifice: boolean,
): BuntAction {
  const reads = boundedRating(batter.traits?.reads);
  const outside = Math.abs(pitch.x) >= 1.17 || Math.abs(pitch.y) >= 1.17;
  const pullback = Math.max(
    0,
    Math.min(1, tuning.pullbackChance + reads * 0.15 + Number(outside) * 0.2),
  );
  if (pullbackRoll >= pullback) return sacrifice ? 'sacrifice' : 'hit';
  return !outside && swingRoll < (count.strikes === 2 ? 0.65 : 0.35) ? 'swing' : 'take';
}
