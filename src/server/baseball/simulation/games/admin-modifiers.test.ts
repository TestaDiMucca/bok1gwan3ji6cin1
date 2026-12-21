import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { GameEvent } from '#models/game-result';
import { adminGameModifiers } from './admin-modifiers.ts';

it('collects private modifiers and aligns pitchers with completed plays', () => {
  const fixture = {
    ...exhibitionFixture,
    gameModifier: {
      version: 1 as const,
      kind: 'luckyBatter' as const,
      targetId: 'eli-marin',
      effects: { contactScale: 4 },
    },
    away: {
      ...exhibitionFixture.away,
      modifiers: [{ kind: 'hot' as const, magnitude: 0.2, remainingInnings: 3 }],
      lineup: [
        {
          ...exhibitionFixture.away.lineup[0],
          modifiers: [{ kind: 'awareness' as const, magnitude: 0.15, remainingInnings: 2 }],
        },
        ...exhibitionFixture.away.lineup.slice(1),
      ],
    },
  };
  const events = [{ play: {}, pitcherId: 'theo-reed' }] as unknown as GameEvent[];

  expect(adminGameModifiers(fixture, events)).toEqual({
    game: fixture.gameModifier,
    players: {
      'eli-marin': fixture.away.lineup[0].modifiers,
    },
    teams: { away: fixture.away.modifiers },
    playPitchers: ['theo-reed'],
  });
});
