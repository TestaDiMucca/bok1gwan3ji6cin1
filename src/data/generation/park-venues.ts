import type { CityTier } from '#models/world-enrichment';
import type { ParkProposal, ParkTier, ParkWallDistances } from '#models/park';
import { parkQuirkCatalog } from '#models/park-quirks';
import { neutralParkWalls } from '#helpers/parks/geometry';
import type { Random } from '#helpers/random';
import { generateParkLayout, generateParkSurface } from './park-layout.ts';
import { generateWallHeights } from './park-wall-heights.ts';

type WallGenerationProfile = {
  readonly sideSpread: number;
  readonly centerSpread: number;
  readonly maximumCornerDifference: number;
  readonly sideRange: readonly [number, number];
  readonly centerRange: readonly [number, number];
};

export const parkVenueTuning = {
  neutralWalls: neutralParkWalls,
  generationPresets: {
    compact: { leftField: 300, centerField: 375, rightField: 300 },
    standard: { leftField: 330, centerField: 400, rightField: 330 },
    spacious: { leftField: 350, centerField: 420, rightField: 350 },
  } satisfies Record<string, ParkWallDistances>,
  wallDistanceBounds: { minimumFeet: 250, maximumFeet: 500 },
  eventVenueChance: 0.15,
  // Sets the lumpy-grass generation chance for each park tier.
  lumpyGrassChance: { sun: 0, earth: 0.1, moon: 0.3 } satisfies Record<ParkTier, number>,
  // Interpolates the alley chance from short to deep center-field walls.
  triplesAlley: {
    minimumCenterFeet: 350,
    maximumCenterFeet: 460,
    minChance: 0.05,
    maxChance: 0.25,
  },
  wallGeneration: {
    sun: {
      sideSpread: 8,
      centerSpread: 8,
      maximumCornerDifference: 10,
      sideRange: [320, 340],
      centerRange: [390, 410],
    },
    earth: {
      sideSpread: 20,
      centerSpread: 20,
      maximumCornerDifference: 20,
      sideRange: [305, 355],
      centerRange: [380, 420],
    },
    moon: {
      sideSpread: 55,
      centerSpread: 60,
      maximumCornerDifference: 40,
      sideRange: [275, 385],
      centerRange: [350, 460],
    },
  } satisfies Record<ParkTier, WallGenerationProfile>,
  capacity: {
    minimum: 1000,
    walls: { moon: 12000, earth: 30000 },
    cityMaximum: {
      topLevel: 70000,
      lowerLevel: 35000,
      moonLevel: 18000,
      hometownOnly: 9000,
    } satisfies Record<CityTier, number>,
    defaults: {
      topLevel: 30000,
      lowerLevel: 16000,
      moonLevel: 8000,
      hometownOnly: 4000,
    } satisfies Record<CityTier, number>,
  },
} as const;

export function parkTierForCapacity(capacity: number): ParkTier {
  if (capacity >= parkVenueTuning.capacity.walls.earth) return 'sun';
  if (capacity >= parkVenueTuning.capacity.walls.moon) return 'earth';
  return 'moon';
}

export function generateParkProposal(
  cityTier: CityTier,
  random: Random,
  heightKey?: { readonly world: string; readonly park: string },
): ParkProposal {
  const capacity = parkVenueTuning.capacity.defaults[cityTier];
  const tier = parkTierForCapacity(capacity);
  const profile = parkVenueTuning.wallGeneration[tier];
  const size = random() + random() - 1;
  const sharedSideOffset = Math.round(size * profile.sideSpread);
  const centerOffset = Math.round(size * profile.centerSpread);
  const cornerDifference = Math.round((random() + random() - 1) * profile.maximumCornerDifference);
  const halfDifference = Math.trunc(cornerDifference / 2);
  const standard = parkVenueTuning.generationPresets.standard;
  const side = (value: number) =>
    Math.max(profile.sideRange[0], Math.min(profile.sideRange[1], value));
  const center = (value: number) =>
    Math.max(profile.centerRange[0], Math.min(profile.centerRange[1], value));
  const eventVenue = parkQuirkCatalog.find(({ key }) => key === 'eventVenue')!;
  const quirks: ParkProposal['quirks'][number][] =
    eventVenue.eligibleTiers?.includes(tier) && random() < parkVenueTuning.eventVenueChance
      ? [
          {
            key: eventVenue.key,
            strength:
              eventVenue.strength[0] + random() * (eventVenue.strength[1] - eventVenue.strength[0]),
          },
        ]
      : [];
  const centerField = center(standard.centerField + centerOffset);
  const lumpyChance = parkVenueTuning.lumpyGrassChance[tier];
  if (!heightKey && lumpyChance > 0 && random() < lumpyChance)
    quirks.push({ key: 'lumpyGrass', strength: 1 });
  const alley = parkVenueTuning.triplesAlley;
  const depth = Math.max(
    0,
    Math.min(
      1,
      (centerField - alley.minimumCenterFeet) / (alley.maximumCenterFeet - alley.minimumCenterFeet),
    ),
  );
  if (!heightKey && random() < alley.minChance + depth * (alley.maxChance - alley.minChance))
    quirks.push({ key: 'triplesAlley', strength: 1 });
  const wallDistances = {
    leftField: side(standard.leftField + sharedSideOffset + halfDifference),
    centerField,
    rightField: side(standard.rightField + sharedSideOffset - halfDifference),
  };
  const layout = heightKey
    ? generateParkLayout(heightKey.world + '/' + heightKey.park, tier, undefined, wallDistances)
    : undefined;
  return {
    capacity,
    tier,
    ...(heightKey && { wallHeights: generateWallHeights(heightKey.world, heightKey.park) }),
    wallDistances,
    ...(layout && { layout, surface: generateParkSurface(layout) }),
    quirks,
  };
}
