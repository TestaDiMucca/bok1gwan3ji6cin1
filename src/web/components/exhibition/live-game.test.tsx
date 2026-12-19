import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import type { ExhibitionSnapshot } from '#models/exhibition';
import { LiveGame } from './live-game.tsx';
import { SessionProvider } from '#components/management/session';

vi.mock('#components/portraits/appearance', async () => {
  const { createContext, createElement } = await import('react');
  return {
    IdentityMark: ({ identity }: { identity: { logoId?: string } }) =>
      createElement('span', { 'data-logo': identity.logoId }),
    JerseyColorContext: createContext<string | undefined>(undefined),
    PortraitAppearance: () => null,
  };
});

it('shows each team logo before its batter and pitcher name', () => {
  const fixture = {
    ...exhibitionFixture,
    away: { ...exhibitionFixture.away, logoId: 'away-logo' },
    home: { ...exhibitionFixture.home, logoId: 'home-logo' },
  };
  const scorecard = createScorecard(fixture);
  const batterId = fixture.away.lineup[0].id;
  const pitcherId = fixture.home.startingPitcher.id;
  const exhibition: Extract<ExhibitionSnapshot, { status: 'playing' }> = {
    ...fixture,
    seasonBox: {
      [batterId]: {
        batting: {
          atBats: 2,
          runs: 0,
          hits: 1,
          runsBattedIn: 0,
          walks: 0,
          strikeouts: 0,
          intentionalWalks: 0,
          games: 1,
          homeRuns: 0,
          totalBases: 1,
          plateAppearances: 2,
          hitByPitch: 0,
          sacrificeFlies: 0,
          sacrificeBunts: 0,
          groundedIntoDoublePlay: 0,
          stolenBases: 0,
          caughtStealing: 0,
          leftOnBase: 0,
          rispHits: 0,
          rispAtBats: 0,
          doubles: 0,
          triples: 0,
        },
        pitching: null,
      },
      [pitcherId]: {
        batting: null,
        pitching: {
          outs: 3,
          hits: 2,
          runs: 1,
          walks: 1,
          strikeouts: 0,
          pitches: 10,
          starts: 1,
          earnedRuns: 1,
          hitBatters: 0,
          wildPitches: 0,
          balks: 0,
          pickoffs: 0,
          appearances: 1,
          gamesFinished: 0,
          homeRunsAllowed: 0,
          battersFaced: 4,
          strikes: 6,
          groundOuts: 0,
          airOuts: 0,
        },
      },
    },
    status: 'playing',
    position: {
      inning: 1,
      batting: 'away',
      batterId,
      count: { balls: 0, strikes: 0 },
      outs: 0,
      bases: [null, null, null],
      runs: { away: 0, home: 0 },
      fielders: { P: pitcherId },
    },
    lineScore: scorecard.lineScore(),
    boxScore: scorecard.boxScore(),
    latest: null,
    lastBallInPlay: null,
    recentPlays: [],
    atBat: { batterId, pitches: [] },
  };
  const markup = renderToStaticMarkup(
    createElement(SessionProvider, null, createElement(LiveGame, { exhibition })),
  );

  expect(markup.indexOf('data-logo="away-logo"')).toBeLessThan(markup.indexOf('Eli Marín'));
  expect(markup.indexOf('data-logo="home-logo"')).toBeLessThan(markup.indexOf('Theo Reed'));
  expect(markup).toContain('AB 2 · AVG .500 · OPS 1.000');
  expect(markup).toContain('IP 1.0 · ERA 9.00 · WHIP 3.000');
});
