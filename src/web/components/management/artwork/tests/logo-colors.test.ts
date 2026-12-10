import { expect, it } from 'vitest';
import { suggestedClubColors } from '../logo-colors.ts';

it('uses a complementary secondary color for a single-color logo', () => {
  expect(suggestedClubColors(['#ff0000'])).toEqual({
    primaryColor: '#ff0000',
    secondaryColor: '#94e6e6',
  });
  expect(suggestedClubColors(['#ffffff']).secondaryColor).toBe('#000000');
  expect(suggestedClubColors(['#123456', '#abcdef']).secondaryColor).toBe('#abcdef');
});
