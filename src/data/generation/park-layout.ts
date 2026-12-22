import type {
  ParkBoundaryType,
  ParkFamily,
  ParkLayout,
  ParkMaterial,
  ParkSurfaceState,
} from '#models/park-layout';
import type { ParkTier, ParkWallDistances } from '#models/park';
import { randomFor } from '#helpers/generation/selection';
import { wallDistanceFeet } from '#helpers/parks/distance';

const weights: Record<ParkTier, readonly [number, number, number, number]> = {
  // Smaller parks have more room for fences, trees and open fields.
  sun: [90, 9, 1, 0],
  earth: [60, 28, 8, 4],
  moon: [30, 35, 20, 15],
};
const types: readonly ParkBoundaryType[] = ['wall', 'fence', 'treeline', 'open'];

export function defaultParkAlleys(walls: ParkWallDistances) {
  const alleyBearing = Math.tan(Math.PI / 8);
  return {
    leftCenter: Math.round(wallDistanceFeet(walls, { x: -alleyBearing, y: 1 })),
    rightCenter: Math.round(wallDistanceFeet(walls, { x: alleyBearing, y: 1 })),
  };
}

function generatedAlleys(family: ParkFamily, walls?: ParkWallDistances) {
  if (
    family !== 'jewelBox' ||
    !walls ||
    (walls.leftField === walls.centerField && walls.rightField === walls.centerField)
  )
    return undefined;
  return defaultParkAlleys(walls);
}

export function generateParkLayout(
  seed: string,
  tier: ParkTier,
  family?: ParkFamily,
  walls?: ParkWallDistances,
  variant = 0,
): ParkLayout {
  const layout = randomFor(26, seed + '/layout-v1/' + variant);
  const appearance = randomFor(26, seed + '/boundary-v1/' + variant);
  const families: readonly ParkFamily[] = ['wooden', 'jewelBox', 'multipurpose', 'contemporary'];
  const chosen = family ?? families[Math.min(3, Math.floor(layout() * 4))];
  const allowed = chosen === 'multipurpose' ? [true, true, false, false] : [true, true, true, true];
  const values = weights[tier].map((weight, index) => (allowed[index] ? weight : 0));
  let roll = appearance() * values.reduce((a, b) => a + b, 0);
  let index = 0;
  while (index < values.length - 1 && roll >= values[index]) roll -= values[index++];
  const type = types[index];
  const material: ParkMaterial =
    type === 'fence'
      ? 'wood'
      : chosen === 'wooden'
        ? 'wood'
        : chosen === 'jewelBox'
          ? 'masonry'
          : chosen === 'multipurpose'
            ? 'padding'
            : 'neutral';
  const compact = chosen === 'wooden' || chosen === 'jewelBox';
  const anchors = generatedAlleys(chosen, walls);
  return {
    version: 1,
    generation: 1,
    seed,
    variant,
    family: chosen,
    backdrop: type === 'treeline' ? 'trees' : type === 'open' ? 'none' : 'seating',
    foul: { left: compact ? 38 : 55, right: compact ? 38 : 55, backstop: compact ? 55 : 65 },
    ...(anchors && { anchors }),
    sections: [{ from: -45, to: 45, type, material, height: compact ? 12 : 9 }],
  };
}

export function regenerateParkBoundary(layout: ParkLayout, tier: ParkTier): ParkLayout {
  const generated = generateParkLayout(
    layout.seed,
    tier,
    layout.family,
    undefined,
    (layout.variant ?? 0) + 1,
  );
  return {
    ...layout,
    legacyWalls: undefined,
    variant: generated.variant,
    backdrop: generated.backdrop,
    sections: generated.sections,
  };
}

/** Multipurpose sites use turf more often than other park families. */
export function generateParkSurface(layout: ParkLayout): ParkSurfaceState {
  const random = randomFor(26, layout.seed + '/surface-v1');
  return {
    type: random() < (layout.family === 'multipurpose' ? 0.35 : 0.05) ? 'turf' : 'grass',
    condition: 95,
  };
}
