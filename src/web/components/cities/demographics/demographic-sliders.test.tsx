import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { defaultLocaleWeights } from '#data/generation/city-regions';
import { DemographicSliders } from './demographic-sliders.tsx';

it('shows one slider per language group and regional labels for English locales', () => {
  const markup = renderToStaticMarkup(
    createElement(DemographicSliders, {
      value: defaultLocaleWeights('southWest'),
      change: () => undefined,
    }),
  );
  expect(markup.match(/aria-label="Spanish"/g)).toHaveLength(1);
  expect(markup.match(/aria-label="Cantonese"/g)).toHaveLength(1);
  expect(markup).toContain('aria-label="India"');
  expect(markup).not.toContain('English (India)');
  expect(markup).not.toContain('Cantonese (Hong Kong)');
});
