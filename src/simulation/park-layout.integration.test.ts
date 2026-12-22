import { expect, it } from 'vitest';
import { generateParkLayout } from '#data/generation/park-layout';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import { standardV25 } from '#data/simulation/profiles/slice1/standard-v25';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import type { FrozenParkContext } from '#models/park';
import { simulateGame } from './game.ts';

const walls = { leftField: 100, centerField: 110, rightField: 100 };
const park: FrozenParkContext = {
  id: 'park',
  revision: 1,
  cityId: 'city',
  city: 'City',
  name: 'Park',
  tier: 'moon',
  capacity: 1000,
  quirks: [],
  policy: parkEffectPolicy,
  wallDistances: walls,
  wallHeights: { leftField: 12, centerField: 12, rightField: 12 },
  surface: { type: 'grass', condition: 95 },
  layout: {
    ...generateParkLayout('test', 'moon', 'wooden', walls),
    sections: [
      { from: -45, to: -15, type: 'wall', material: 'wood', height: 12 },
      { from: -15, to: 15, type: 'treeline', material: 'neutral' },
      { from: 15, to: 45, type: 'open', material: 'neutral' },
    ],
  },
};

function games(context: FrozenParkContext) {
  return Array.from({ length: 12 }, (_, i) =>
    simulateGame(
      { ...exhibitionFixture, seed: 700 + i, parkContext: context },
      exhibitionPitching,
      standardV25,
      9,
    ),
  );
}

it('records virtual awards and physical rebounds in mixed parks', () => {
  const plays = games(park).flatMap((game) => game.plays);
  const awards = plays.filter((play) => play.contact?.boundary?.kind === 'parkRule');
  expect(awards.length).toBeGreaterThan(0);
  expect(awards.every((play) => play.outcome === 'double' || play.outcome === 'homeRun')).toBe(
    true,
  );
  const rebounds = plays.filter(
    (play) =>
      play.contact?.kind === 'groundBall' &&
      play.contact.wall &&
      !play.contact.boundary &&
      (play.contact.motion?.length ?? 0) > 1,
  );
  expect(rebounds.length).toBeGreaterThan(0);
});

it('keeps neutral grass and maintained grass identical and changes turf travel', () => {
  const neutral = games(park);
  expect(games({ ...park, surface: { type: 'grass', condition: 90 } })).toEqual(neutral);
  expect(games({ ...park, surface: { type: 'turf', condition: 95 } })).not.toEqual(neutral);
  expect(games({ ...park, surface: { type: 'grass', condition: 65 } })).not.toEqual(neutral);
});
