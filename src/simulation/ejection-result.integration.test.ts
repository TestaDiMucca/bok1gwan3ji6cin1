import { expect, it, vi } from 'vitest';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { hotheadEjection } from '#simulation/differentiation/hothead';
import { playGame } from './game.ts';

vi.mock('#simulation/differentiation/hothead', () => ({ hotheadEjection: vi.fn() }));

it('retains the ejection and its order on a game-ending pitch', () => {
  const fixture = {
    ...exhibitionFixture,
    differentiation: { quirks: true, modifiers: false },
  };
  const tuning = {
    ...standardV16,
    v3: { ...standardV16.v3, hothead: { edgeWidth: 0.1, chance: 0.1 } },
  };
  const baseline = [...playGame(fixture, exhibitionPitching, tuning, 7)].at(-1)!;
  expect(baseline.result).toBeDefined();
  vi.mocked(hotheadEjection).mockImplementation(({ event }) =>
    event.sequence === baseline.event.sequence
      ? {
          side: event.batting,
          playerId: event.batterId,
          role: 'batter',
          reason: 'arguingCall',
        }
      : undefined,
  );
  const final = [...playGame(fixture, exhibitionPitching, tuning, 7)].at(-1)!;
  expect(final.result?.ejections).toEqual([
    expect.objectContaining({
      playerId: baseline.event.batterId,
      sequence: baseline.event.sequence,
      inning: baseline.event.inning,
      batting: baseline.event.batting,
      afterPlateAppearances: final.result?.plays.length,
    }),
  ]);
  expect(final.result?.plays).toEqual(baseline.result?.plays);
  expect(final.event).toMatchObject({ ejection: { playerId: baseline.event.batterId } });
});
