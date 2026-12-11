import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { GamePitchEvent, PlateAppearanceEvent } from '#models/game-result';
import { openingPosition } from '#simulation/game';
import { createScorecard } from '#simulation/scoring/score-game';
import { RecentPlays } from './live-game.tsx';
import { PlayLog } from './play-log/play-log.tsx';

vi.mock('#components/portraits/appearance', async () => {
  const { createContext } = await import('react');
  return {
    IdentityMark: () => null,
    JerseyColorContext: createContext<string | undefined>(undefined),
    PortraitAppearance: () => null,
  };
});

const batter = exhibitionFixture.away.lineup[0];
const nextBatter = exhibitionFixture.away.lineup[1];
const pitcher = exhibitionFixture.home.startingPitcher;
const pitch = {
  kind: 'fastball' as const,
  velocity: 90,
  x: 0.99,
  y: 0,
  outcome: 'calledStrike' as const,
  countBefore: { balls: 0, strikes: 0 },
};
const ejection = {
  side: 'away' as const,
  playerId: batter.id,
  role: 'batter' as const,
  reason: 'arguingCall' as const,
};
const event: GamePitchEvent = {
  sequence: 1,
  inning: 1,
  batting: 'away',
  batterId: batter.id,
  pitch,
  ejection,
};
const managerEjection = {
  side: 'away' as const,
  managerId: 'manager',
  reason: 'afterPlayerEjection' as const,
};
const score = createScorecard(exhibitionFixture);
const position = openingPosition(exhibitionFixture);

it('shows a nonterminal ejection in recent plays', () => {
  const withManagerEjection = { ...event, managerEjection };
  const exhibition: Extract<ExhibitionSnapshot, { status: 'playing' }> = {
    ...exhibitionFixture,
    status: 'playing',
    position,
    lineScore: score.lineScore(),
    boxScore: score.boxScore(),
    latest: withManagerEjection,
    lastBallInPlay: null,
    recentPlays: [withManagerEjection],
    atBat: { batterId: batter.id, pitches: [pitch] },
  };
  expect(renderToStaticMarkup(<RecentPlays exhibition={exhibition} />)).toContain(
    `${batter.name} ejected`,
  );
  expect(renderToStaticMarkup(<RecentPlays exhibition={exhibition} />)).toContain(
    'Manager ejected',
  );
});

it('orders ejections after their play and before later substitutions in the final log', () => {
  const play = (batterId: string): PlateAppearanceEvent => ({
    inning: 1,
    batting: 'away',
    batterId,
    outcome: 'strikeout',
    outsRecorded: 1,
    scoredPlayerIds: [],
    pitches: [pitch],
    runners: [],
    defense: [],
  });
  const exhibition: Extract<ExhibitionSnapshot, { status: 'final' }> = {
    ...exhibitionFixture,
    status: 'final',
    position,
    latest: event,
    lastBallInPlay: null,
    atBat: { batterId: batter.id, pitches: [] },
    result: {
      ...score.boxScore(),
      plays: [play(batter.id), play(nextBatter.id)],
      ejections: [
        {
          ...ejection,
          playerId: 'unknown-player',
          sequence: 1,
          inning: 1,
          batting: 'away',
          afterPlateAppearances: 0,
        },
        { ...ejection, sequence: 2, inning: 1, batting: 'away', afterPlateAppearances: 1 },
        {
          side: 'home',
          playerId: pitcher.id,
          role: 'pitcher',
          reason: 'arguingCall',
          sequence: 4,
          inning: 1,
          batting: 'away',
          afterPlateAppearances: 2,
        },
      ],
      managerEjections: [
        {
          ...managerEjection,
          sequence: 5,
          inning: 1,
          batting: 'away',
          afterPlateAppearances: 2,
        },
      ],
      substitutions: [
        {
          sequence: 3,
          inning: 1,
          batting: 'away',
          afterPlateAppearances: 1,
          changes: [
            {
              team: 'away',
              outgoingId: batter.id,
              incomingId: nextBatter.id,
              position: 'PH',
              reason: 'ejectedPositionPlayer',
            },
          ],
        },
      ],
    },
  };
  const markup = renderToStaticMarkup(<PlayLog exhibition={exhibition} />);
  const firstPlay = markup.indexOf(batter.name);
  const nonterminalEjection = markup.indexOf('unknown-player ejected');
  const firstEjection = markup.indexOf(`${batter.name} ejected`);
  const replacement = markup.indexOf('Ejection replacement');
  const lastPlay = markup.lastIndexOf(nextBatter.name);
  const lastEjection = markup.indexOf(`${pitcher.name} ejected`);
  const managerEjectionNotice = markup.indexOf('Manager ejected');
  expect(firstPlay).toBeGreaterThanOrEqual(0);
  expect(nonterminalEjection).toBeGreaterThanOrEqual(0);
  expect(firstPlay).toBeGreaterThan(nonterminalEjection);
  expect(firstEjection).toBeGreaterThan(firstPlay);
  expect(replacement).toBeGreaterThan(firstEjection);
  expect(lastPlay).toBeGreaterThan(replacement);
  expect(lastEjection).toBeGreaterThan(lastPlay);
  expect(managerEjectionNotice).toBeGreaterThan(lastEjection);
});

it('renders legacy results without an ejection list', () => {
  const exhibition: Extract<ExhibitionSnapshot, { status: 'final' }> = {
    ...exhibitionFixture,
    status: 'final',
    position,
    latest: null,
    lastBallInPlay: null,
    atBat: { batterId: batter.id, pitches: [] },
    result: { ...score.boxScore(), plays: [] },
  };
  expect(renderToStaticMarkup(<PlayLog exhibition={exhibition} />)).not.toContain('ejected');
});

it('keeps retained ejection notices visible when old play details have been pruned', () => {
  const exhibition: Extract<ExhibitionSnapshot, { status: 'final' }> = {
    ...exhibitionFixture,
    status: 'final',
    position,
    latest: null,
    lastBallInPlay: null,
    atBat: { batterId: batter.id, pitches: [] },
    result: {
      ...score.boxScore(),
      plays: [],
      ejections: [
        { ...ejection, sequence: 10, inning: 2, batting: 'away', afterPlateAppearances: 8 },
      ],
    },
  };
  expect(renderToStaticMarkup(<PlayLog exhibition={exhibition} />)).toContain(
    `${batter.name} ejected`,
  );
});
