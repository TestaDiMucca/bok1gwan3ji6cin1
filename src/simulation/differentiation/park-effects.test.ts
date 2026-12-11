import { expect, it } from 'vitest';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import { exhibitionFixture as fixture } from '#fixtures/exhibition';
import type { FrozenParkContext } from '#models/park';
import { resolveV3Play } from '#simulation/decisions/pitch-contact/contact-v3';
import { applyParkWall, homeParkModifierEffects } from './park-effects.ts';

function park(
  wallDistances = parkEffectPolicy.neutralWalls,
  quirks: FrozenParkContext['quirks'] = [],
): FrozenParkContext {
  return {
    id: 'park',
    revision: 3,
    cityId: 'city',
    city: 'City',
    name: 'Ballpark',
    capacity: 30000,
    tier: 'earth',
    wallDistances,
    quirks,
    policy: parkEffectPolicy,
  };
}

const flyBall = (x: number, y: number) => ({
  x,
  y,
  launchAngle: 30,
  kind: 'flyBall' as const,
  fielder: 'LF' as const,
  fielding: {
    fielder: 'LF' as const,
    reactionMs: 100,
    arrivalMs: 500,
    ballArrivalMs: 500,
    misplay: 'muff' as const,
  },
});

it('applies neutral and adjusted walls before fielding is resolved', () => {
  expect(applyParkWall(park(), 'flyout', flyBall(0, 1.01)).outcome).toBe('homeRun');
  expect(applyParkWall(park(), 'homeRun', flyBall(0, 0.99)).outcome).toBe('flyout');

  const shorterLeft = park({ ...parkEffectPolicy.neutralWalls, leftField: 300 });
  const cleared = applyParkWall(shorterLeft, 'flyout', flyBall(-0.55, 0.8));
  expect(cleared.outcome).toBe('homeRun');
  expect(cleared.contact).not.toHaveProperty('fielding');
  expect(cleared.contact).not.toHaveProperty('fielder');

  const longerLeft = park({ ...parkEffectPolicy.neutralWalls, leftField: 360 });
  const returned = applyParkWall(longerLeft, 'homeRun', flyBall(-0.55, 0.8));
  expect(returned.outcome).toBe('flyout');
  expect(returned.contact.fielder).toBeUndefined();
  expect(returned.contact.fielding).toBeUndefined();

  const oppositeSide = applyParkWall(shorterLeft, 'flyout', flyBall(0.55, 0.8));
  expect(oppositeSide.outcome).toBe('flyout');
});

it('keeps wall-clearing plays cleanly scored and preserves legacy behavior without park context', () => {
  const oldContact = flyBall(-0.55, 0.8);
  expect(applyParkWall(undefined, 'homeRun', oldContact)).toEqual({
    outcome: 'homeRun',
    contact: oldContact,
  });

  const { outcome, contact } = applyParkWall(
    park({ ...parkEffectPolicy.neutralWalls, leftField: 300 }),
    'flyout',
    oldContact,
  );
  const play = resolveV3Play(
    { outcome, contact },
    { batterId: 'batter', bases: [null, null, null], outs: 0 },
    true,
  );
  expect(play).toMatchObject({
    outcome: 'homeRun',
    outsRecorded: 0,
    scoredPlayerIds: ['batter'],
  });
});

it('applies capped passionate-fans contact benefit to the recorded home batting side only', () => {
  const homeFixture = {
    ...fixture,
    parkContext: park(parkEffectPolicy.neutralWalls, [{ key: 'passionateFans', strength: 1 }]),
  };
  expect(homeParkModifierEffects(homeFixture, 'away')).toBeUndefined();
  expect(homeParkModifierEffects(homeFixture, 'home')).toEqual({ contactScale: 1.05 });
  expect(homeParkModifierEffects(homeFixture, 'home', { contactScale: 100 })).toEqual({
    contactScale: parkEffectPolicy.maximumContactScale,
  });
  expect(homeParkModifierEffects(fixture, 'home')).toBeUndefined();
});
