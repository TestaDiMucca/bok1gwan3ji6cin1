import { expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { managerStrategyTuning } from '#data/simulation/managers/strategy';
import {
  emergencyExhibitionFixture,
  exhibitionFixture,
  exhibitionPitching,
} from '#fixtures/exhibition';
import type { ExhibitionFixture, ExhibitionTeam } from '#models/exhibition';
import { neutralManagerTraits } from '#models/league/manager';
import { strategyPolicy } from '#simulation/decisions/managers/strategy/policy';
import { RecentPlays } from '#components/exhibition/live-game';
import { PlayLog } from '#components/exhibition/play-log/play-log';
import { createPlayback, type FrozenGame } from './playback.ts';

vi.mock('#components/portraits/appearance', async () => {
  const { createContext } = await import('react');
  return {
    IdentityMark: () => null,
    JerseyColorContext: createContext<string | undefined>(undefined),
    PortraitAppearance: () => null,
  };
});

function inputs(fixture: ExhibitionFixture, reserve: boolean): FrozenGame {
  const batter = fixture.away.lineup[0];
  const managerStrategy = {
    managerId: 'manager',
    managerRevision: 0,
    traits: neutralManagerTraits,
    policy: strategyPolicy(standardV8.lineup, managerStrategyTuning),
    plan: {
      version: 1 as const,
      baseline: 'test',
      managerId: 'manager',
      managerRevision: 0,
      completedGames: 0,
      lineup: [],
      rotation: [],
      nextDue: [],
      changedAt: {},
    },
  } as NonNullable<ExhibitionTeam['managerStrategy']>;
  return {
    fixture: {
      ...fixture,
      differentiation: { quirks: true, modifiers: false },
      away: {
        ...fixture.away,
        lineup: [
          { ...batter, quirks: [{ key: 'hothead', strength: 0.5 }] },
          ...fixture.away.lineup.slice(1),
        ],
        managerQuirks: [{ key: 'hothead', strength: 0.5 }],
        managerQuirkTuning: { hothead: { managerEjectionChance: 1 } },
        managerStrategy,
        available: {
          bench: reserve ? [{ ...batter, id: 'replacement' }] : [],
          relief: [],
        },
      },
    },
    pitchers: exhibitionPitching,
    tuning: {
      ...standardV16,
      v3: { ...standardV16.v3, hothead: { edgeWidth: 2, chance: 1 } },
    },
    engine: 7,
  };
}

function findNonterminalEjection(base: FrozenGame) {
  for (let seed = 1; seed <= 100; seed++) {
    const frozen = { ...base, fixture: { ...base.fixture, seed } };
    const playback = createPlayback(frozen);
    let appearances = 0;
    for (let cursor = 1; cursor <= 100 && playback.snapshot().status === 'playing'; cursor++) {
      const event = playback.advance();
      if (event?.play) appearances++;
      const snapshot = playback.snapshot();
      if (event?.ejection && !event.play && snapshot.status === 'playing')
        return { frozen, playback, event, snapshot, cursor, appearances };
    }
  }
  throw new Error('No nonterminal ejection found.');
}

it('retains a nonterminal ejection in recent plays and in the final result after replay', () => {
  const { frozen, playback, event, snapshot, cursor, appearances } = findNonterminalEjection(
    inputs(exhibitionFixture, true),
  );
  expect(snapshot.recentPlays).toContainEqual(event);
  expect(event.managerEjection).toBeDefined();
  expect(renderToStaticMarkup(createElement(RecentPlays, { exhibition: snapshot }))).toContain(
    `${frozen.fixture.away.lineup[0].name} ejected`,
  );
  expect(renderToStaticMarkup(createElement(RecentPlays, { exhibition: snapshot }))).toContain(
    'Manager ejected',
  );
  const replay = createPlayback(JSON.parse(JSON.stringify(frozen)) as FrozenGame);
  for (let i = 0; i < cursor; i++) replay.advance();
  expect(replay.snapshot()).toEqual(snapshot);
  while (playback.snapshot().status === 'playing') playback.advance();
  while (replay.snapshot().status === 'playing') replay.advance();
  const final = playback.snapshot();
  expect(final.status).toBe('final');
  if (final.status !== 'final') return;
  expect(replay.snapshot()).toEqual(final);
  expect(renderToStaticMarkup(createElement(PlayLog, { exhibition: final }))).toContain(
    `${frozen.fixture.away.lineup[0].name} ejected`,
  );
  expect(renderToStaticMarkup(createElement(PlayLog, { exhibition: final }))).toContain(
    'Manager ejected',
  );
  expect(final.result.ejections).toContainEqual({
    ...event.ejection,
    sequence: event.sequence,
    inning: event.inning,
    batting: event.batting,
    afterPlateAppearances: appearances,
  });
  expect(final.result.managerEjections).toContainEqual({
    ...event.managerEjection,
    sequence: event.sequence,
    inning: event.inning,
    batting: event.batting,
    afterPlateAppearances: appearances,
  });
});

it('retains the ejection when an exhausted roster forfeits before the next pitch', () => {
  const { playback, event } = findNonterminalEjection(inputs(emergencyExhibitionFixture, false));
  playback.advance();
  const final = playback.snapshot();
  expect(final.status).toBe('final');
  if (final.status !== 'final') return;
  expect(final.result.forfeit?.losingSide).toBe('away');
  expect(final.result.ejections).toContainEqual(
    expect.objectContaining({ ...event.ejection, sequence: event.sequence }),
  );
});
