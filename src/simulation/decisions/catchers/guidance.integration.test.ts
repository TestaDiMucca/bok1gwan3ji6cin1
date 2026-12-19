import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { ExhibitionTeam } from '#models/exhibition';
import { standardV12 } from '#data/simulation/profiles/slice1/standard-v12';
import { simulateGame } from '#simulation/game';
import type { CatcherGuidanceTuning } from './guidance.ts';

const guidance: CatcherGuidanceTuning = {
  version: 1,
  mixAdjustment: 0.06,
  zoneAdjustment: 0.005,
  preparationMs: 20,
};
function defense(reads?: number): ExhibitionTeam {
  return {
    ...exhibitionFixture.home,
    lineup: exhibitionFixture.home.lineup.map((player) => ({
      ...player,
      traits: { speed: 0, reads: player.position === 'C' ? reads : 0 },
    })),
  };
}

it('replays a neutral-catcher game exactly as the omitted legacy guidance path', () => {
  const fixture = {
    ...exhibitionFixture,
    rules: { ...exhibitionFixture.rules, regulationInnings: 1 },
    away: {
      ...exhibitionFixture.away,
      lineup: exhibitionFixture.away.lineup.map((player) =>
        player.position === 'C' ? { ...player, traits: { ...player.traits, reads: 0 } } : player,
      ),
    },
    home: defense(0),
  };
  const pitchers = {
    away: [{ kind: 'fastball' as const, velocity: 90 }],
    home: [{ kind: 'fastball' as const, velocity: 90 }],
  } as const;
  const legacy = simulateGame(fixture, pitchers, standardV12, 9);
  expect(simulateGame(fixture, pitchers, { ...standardV12, catcher: guidance }, 9)).toEqual(legacy);
});
