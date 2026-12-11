import { describe, expect, it } from 'vitest';
import { randomFor } from '#helpers/generation/selection';
import type { CityTier } from '#models/world-enrichment';
import { generateParkProposal, parkVenueTuning } from './park-venues.ts';

function sequenceRandom(...values: number[]) {
  let index = 0;
  return () => values[index++] ?? 0.5;
}

describe('generated park venues', () => {
  it('uses the standard distances at the center of the generation profile', () => {
    expect(generateParkProposal('lowerLevel', () => 0.5)).toMatchObject({
      capacity: parkVenueTuning.capacity.defaults.lowerLevel,
      tier: 'earth',
      wallDistances: parkVenueTuning.generationPresets.standard,
    });
  });

  it('keeps proposals repeatable from the same generation seed', () => {
    const generate = (cityTier: CityTier, seed: number) =>
      generateParkProposal(cityTier, randomFor(seed, 'park-walls/team-1'));
    expect(generate('moonLevel', 47)).toEqual(generate('moonLevel', 47));
    expect(generate('moonLevel', 47)).not.toEqual(generate('moonLevel', 48));
  });

  it('generates Event venue quirks deterministically for eligible Sun-tier parks only', () => {
    const eligible = generateParkProposal('topLevel', sequenceRandom(0.5, 0.5, 0.5, 0.5, 0, 0.5));
    const ineligible = generateParkProposal('lowerLevel', sequenceRandom(0.5, 0.5, 0.5, 0.5, 0.5));
    expect(eligible.tier).toBe('sun');
    expect(eligible.quirks).toEqual([{ key: 'eventVenue', strength: 0.75 }]);
    expect(ineligible.quirks).toEqual([]);

    const seed = Array.from({ length: 100 }, (_, value) => value).find((value) =>
      generateParkProposal('topLevel', randomFor(value, 'park-walls/team-1')).quirks.some(
        ({ key }) => key === 'eventVenue',
      ),
    );
    expect(seed).toBeDefined();
    const generate = () => generateParkProposal('topLevel', randomFor(seed!, 'park-walls/team-1'));
    expect(generate().quirks).toContainEqual({ key: 'eventVenue', strength: expect.any(Number) });
    expect(generate()).toEqual(generate());
  });

  it('uses the requested lumpy-grass chances for each tier', () => {
    const generate = (tier: CityTier, draw: number) =>
      generateParkProposal(tier, sequenceRandom(0.5, 0.5, 0.5, 0.5, draw, 0.5)).quirks;
    expect(generate('topLevel', 0).some(({ key }) => key === 'lumpyGrass')).toBe(false);
    expect(generate('lowerLevel', 0.099).some(({ key }) => key === 'lumpyGrass')).toBe(true);
    expect(generate('lowerLevel', 0.1).some(({ key }) => key === 'lumpyGrass')).toBe(false);
    expect(generate('moonLevel', 0.299).some(({ key }) => key === 'lumpyGrass')).toBe(true);
    expect(generate('moonLevel', 0.3).some(({ key }) => key === 'lumpyGrass')).toBe(false);
  });

  it('makes triples alley more likely as the center-field fence gets deeper', () => {
    const generate = (size: number) =>
      generateParkProposal(
        'lowerLevel',
        sequenceRandom(size, size, 0.5, 0.5, 0.99, 0.13),
      );
    const short = generate(0);
    const long = generate(0.999);
    expect(long.wallDistances.centerField).toBeGreaterThan(short.wallDistances.centerField);
    expect(short.quirks.some(({ key }) => key === 'triplesAlley')).toBe(false);
    expect(long.quirks.some(({ key }) => key === 'triplesAlley')).toBe(true);
  });

  it('correlates park size and allows more lower-tier asymmetry within tuned ranges', () => {
    const smaller = generateParkProposal('moonLevel', () => 0);
    const larger = generateParkProposal('moonLevel', () => 0.999999);
    expect(smaller.wallDistances).toEqual({
      leftField: 275,
      centerField: 350,
      rightField: 295,
    });
    expect(larger.wallDistances).toEqual({
      leftField: 385,
      centerField: 460,
      rightField: 365,
    });

    const asymmetric = generateParkProposal(
      'moonLevel',
      sequenceRandom(0.5, 0.5, 0.999999, 0.999999),
    );
    expect(asymmetric.wallDistances).toMatchObject({ leftField: 350, rightField: 310 });
    expect(Math.abs(asymmetric.wallDistances.leftField - asymmetric.wallDistances.rightField)).toBe(
      parkVenueTuning.wallGeneration.moon.maximumCornerDifference,
    );

    for (const tier of ['sun', 'earth', 'moon'] as const) {
      const { sideRange, centerRange, maximumCornerDifference } =
        parkVenueTuning.wallGeneration[tier];
      const proposal = generateParkProposal(
        tier === 'sun' ? 'topLevel' : tier === 'earth' ? 'lowerLevel' : 'moonLevel',
        sequenceRandom(0, 0, 0.999999, 0.999999),
      );
      expect(proposal.wallDistances.leftField).toBeGreaterThanOrEqual(sideRange[0]);
      expect(proposal.wallDistances.leftField).toBeLessThanOrEqual(sideRange[1]);
      expect(proposal.wallDistances.rightField).toBeGreaterThanOrEqual(sideRange[0]);
      expect(proposal.wallDistances.rightField).toBeLessThanOrEqual(sideRange[1]);
      expect(proposal.wallDistances.centerField).toBeGreaterThanOrEqual(centerRange[0]);
      expect(proposal.wallDistances.centerField).toBeLessThanOrEqual(centerRange[1]);
      expect(
        Math.abs(proposal.wallDistances.leftField - proposal.wallDistances.rightField),
      ).toBeLessThanOrEqual(maximumCornerDifference);
    }
  });
});
