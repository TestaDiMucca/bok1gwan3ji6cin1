import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { BoxScore } from './box-score.tsx';

vi.mock('#components/portraits/appearance', () => ({
  IdentityMark: () => null,
  JerseyColorContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
  PortraitAppearance: () => null,
}));
vi.mock('#components/players/player-preview', () => ({ PlayerPreview: () => null }));

it('hides the club link for all-star box scores', () => {
  const snapshot = createPlayback({
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  }).snapshot();
  const render = (hideTeamLink: boolean) =>
    renderToStaticMarkup(
      <MemoryRouter>
        <BoxScore
          exhibition={snapshot}
          league={{ leagueId: 'continental' }}
          hideTeamLink={hideTeamLink}
        />
      </MemoryRouter>,
    );
  expect(render(false)).toContain('Go to team');
  expect(render(true)).not.toContain('Go to team');
});

it('shows a targeted game modifier beside only the selected player', () => {
  const snapshot = createPlayback({
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  }).snapshot();
  const targetId = snapshot.away.startingPitcher.id;
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <BoxScore
        exhibition={snapshot}
        adminModifiers={{
          game: { version: 1, kind: 'luckyPitcher', targetId, effects: {} },
          players: {},
          teams: {},
        }}
      />
    </MemoryRouter>,
  );
  expect(markup).toContain('aria-label="Lucky pitcher"');
});

it('selects the requested club and ignores unrelated team IDs', () => {
  const snapshot = createPlayback({
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  }).snapshot();
  function render(team: string) {
    return renderToStaticMarkup(
      <MemoryRouter initialEntries={[`/game?team=${team}`]}>
        <BoxScore exhibition={snapshot} />
      </MemoryRouter>,
    );
  }
  const selected = (markup: string, name: string) =>
    new RegExp(`role="tab"[^>]*aria-selected="true"[^>]*>${name}<`).test(markup);
  expect(selected(render(exhibitionFixture.home.id), exhibitionFixture.home.name)).toBe(true);
  expect(selected(render(exhibitionFixture.away.id), exhibitionFixture.away.name)).toBe(true);
  expect(selected(render('unknown'), exhibitionFixture.away.name)).toBe(true);
});

it('shows the umpire crew chief beneath the manager when available', () => {
  const snapshot = createPlayback({
    fixture: { ...exhibitionFixture, umpireChief: 'Jordan Lee', umpireChiefId: 'league/umpire/1' },
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  }).snapshot();
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <BoxScore exhibition={snapshot} />
    </MemoryRouter>,
  );
  expect(markup).toContain('Umpire crew chief');
  expect(markup).toContain('Jordan Lee');
  expect(markup).toContain('href="/umpires/league%2Fumpire%2F1"');
  expect(markup.indexOf('Umpire crew chief')).toBeGreaterThan(markup.indexOf('Manager ·'));
});

it('shows final pitcher decisions and season records beside their names', () => {
  const playback = createPlayback({
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  });
  while (playback.snapshot().status !== 'final') playback.advance();
  const snapshot = playback.snapshot();
  if (snapshot.status !== 'final') throw new Error('Expected a final game.');
  const id = snapshot.away.startingPitcher.id;
  const markup = renderToStaticMarkup(
    <MemoryRouter initialEntries={[`/game?team=${snapshot.away.id}`]}>
      <BoxScore
        exhibition={{
          ...snapshot,
          pitchingDecisions: {
            winningPitcherId: id,
            losingPitcherId: 'other',
            savePitcherId: id,
            holdPitcherIds: [id],
          },
          seasonBox: {
            [id]: {
              batting: null,
              pitching: null,
              pitchingRecord: { wins: 4, losses: 2, saves: 3, holds: 5 },
            },
          },
        }}
      />
    </MemoryRouter>,
  );
  expect(markup).toContain('W, 4–2 · SV, 3 · HLD, 5');
});
