import { colord } from 'colord';
import { describe, expect, it } from 'vitest';
import { seededRandom } from '#helpers/random';
import { generateClubColors } from './club-colors.ts';

describe('club colors', () => {
  it('generates deterministic colors where the secondary contrasts with the primary', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const colors = generateClubColors(seededRandom(seed));
      expect(colors).toEqual(generateClubColors(seededRandom(seed)));
      expect(colord(colors.secondaryColor).contrast(colord(colors.primaryColor))).toBeGreaterThan(
        4,
      );
    }
  });
});
