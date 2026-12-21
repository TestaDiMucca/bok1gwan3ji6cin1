import type { ParkWallHeights } from '#models/park';
import { randomFor } from '#helpers/generation/selection';

// Tall walls are uncommon. Shared bases keep adjacent sections similar.
const heightPolicy = {
  tallChance: 0.05,
  ordinary: [6, 12],
  tall: [15, 25],
  sideOffset: 2,
} as const;

export function generateWallHeights(world: string, park: string): ParkWallHeights {
  const random = randomFor(24, `wall-heights/v1/${world}/${park}`);
  const [minimum, maximum] =
    random() < heightPolicy.tallChance ? heightPolicy.tall : heightPolicy.ordinary;
  const base = minimum + random() * (maximum - minimum);
  const side = () =>
    Math.max(minimum, Math.min(maximum, base + (2 * random() - 1) * heightPolicy.sideOffset));
  const round = (value: number) => Math.round(value * 10) / 10;
  return { leftField: round(side()), centerField: round(base), rightField: round(side()) };
}
