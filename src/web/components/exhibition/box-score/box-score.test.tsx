import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { createPlayback } from '#server/games/playback';
import { BoxScore } from './box-score.tsx';

vi.mock('#components/portraits/appearance', () => ({
  IdentityMark: () => null,
  JerseyColorContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
  PortraitAppearance: () => null,
}));
vi.mock('#components/players/player-preview', () => ({ PlayerPreview: () => null }));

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
