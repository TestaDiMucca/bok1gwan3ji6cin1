import type { GamePitcher, LineupPlayer } from '#models/exhibition';
import { assignDefense } from './emergency-lineup.ts';

export function replaceInjuredPosition(
  lineup: readonly LineupPlayer[],
  slot: number,
  pitcherSlot: number,
  reserves: readonly LineupPlayer[],
  healthyPitcher?: GamePitcher,
): { lineup: LineupPlayer[]; pitcherSlot: number } | undefined {
  const excluded =
    pitcherSlot < 0 ? lineup.findIndex(({ position }) => position === 'DH') : pitcherSlot;
  if (reserves.length === 0 && pitcherSlot < 0 && healthyPitcher) {
    const pitcher = {
      ...healthyPitcher,
      position: 'P',
      trainedPitcher: healthyPitcher.trainedPitcher ?? true,
    } as const;
    const batting = lineup.map((player, index) => (index === slot ? pitcher : player));
    const plan = assignDefense(batting, slot);
    return plan && { lineup: plan.lineup, pitcherSlot: slot };
  }
  if (slot === excluded) {
    const reserve = reserves[0];
    return (
      reserve && {
        lineup: lineup.map((player, index) =>
          index === slot ? { ...reserve, position: 'DH' } : player,
        ),
        pitcherSlot,
      }
    );
  }

  let best: ReturnType<typeof assignDefense>;
  for (const reserve of reserves) {
    const candidate = lineup.map((player, index) => (index === slot ? reserve : player));
    const plan = assignDefense(candidate, excluded);
    if (plan && (!best || plan.cost < best.cost)) best = plan;
  }
  return best && { lineup: best.lineup, pitcherSlot };
}
