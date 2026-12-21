import { expect, it } from 'vitest';
import { standardV24 } from '#data/simulation/profiles/slice1/standard-v24';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame } from './game.ts';

it('awards a time-of-pitch double at a named dead-ball zone', () => {
  const parkContext = {
    id: 'park',
    revision: 1,
    cityId: 'city',
    city: 'City',
    name: 'Park',
    capacity: 30000,
    tier: 'earth' as const,
    quirks: [],
    policy: parkEffectPolicy,
    wallDistances: { leftField: 250, centerField: 250, rightField: 250 },
    wallHeights: { leftField: 60, centerField: 60, rightField: 60 },
    groundRules: [{ name: 'Fence opening', from: -45, to: 45, award: 2 as const }],
  };
  const plays = Array.from({ length: 12 }, (_, seed) =>
    [
      ...playGame(
        { ...exhibitionFixture, seed: seed + 50, parkContext },
        exhibitionPitching,
        standardV24,
        9,
      ),
    ].flatMap(({ event }) => (event.play?.contact?.boundary ? [event.play] : [])),
  ).flat();
  expect(plays.length).toBeGreaterThan(0);
  for (const play of plays) {
    expect(play.outcome).toBe('double');
    expect(play.outsRecorded).toBe(0);
    expect(play.defense).toEqual([]);
    expect(play.contact?.boundary).toMatchObject({
      kind: 'parkRule',
      reference: 'timeOfPitch',
      ruleName: 'Fence opening',
    });
  }
});

it('applies named sections to ground balls and leaves live sections in play', () => {
  const parkContext = {
    id: 'park',
    revision: 1,
    cityId: 'city',
    city: 'City',
    name: 'Park',
    capacity: 30000,
    tier: 'earth' as const,
    quirks: [],
    policy: parkEffectPolicy,
    wallDistances: { leftField: 75, centerField: 75, rightField: 75 },
    wallHeights: { leftField: 12, centerField: 12, rightField: 12 },
    groundRules: [{ name: 'Opening', from: -45, to: 45, award: 2 as const }],
  };
  function contacts(award: 0 | 2) {
    return Array.from({ length: 15 }, (_, seed) =>
      [
        ...playGame(
          {
            ...exhibitionFixture,
            seed: seed + 120,
            parkContext: {
              ...parkContext,
              groundRules: [{ ...parkContext.groundRules[0], award }],
            },
          },
          exhibitionPitching,
          standardV24,
          9,
        ),
      ].flatMap(({ event }) => (event.play?.contact ? [event.play.contact] : [])),
    ).flat();
  }
  const dead = contacts(2).filter(
    (contact) => contact.kind === 'groundBall' && contact.boundary?.kind === 'parkRule',
  );
  expect(dead.length).toBeGreaterThan(0);
  expect(dead.every((contact) => contact.motion?.[0].kind === 'roll')).toBe(true);
  expect(contacts(0).some((contact) => contact.boundary?.kind === 'parkRule')).toBe(false);
});
