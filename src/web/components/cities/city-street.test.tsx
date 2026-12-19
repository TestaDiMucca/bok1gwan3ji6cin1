import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CityStreet } from './city-street.tsx';

function street(
  count: number,
  tier: Parameters<typeof CityStreet>[0]['data']['city']['tier'] = 'moonLevel',
  lighting: Parameters<typeof CityStreet>[0]['lighting'] = 'daylight',
) {
  const data: Parameters<typeof CityStreet>[0]['data'] = {
    city: { id: 'city', tier, skyline: null },
    businesses: Array.from({ length: count }, (_, index) => ({
      id: String(index),
      name: 'Shop ' + index,
      size: 'small',
      sector: 'grocer',
      banner: null,
      sponsors: [],
    })),
  };
  return renderToStaticMarkup(<CityStreet data={data} lighting={lighting} />);
}

it('fills short streets with vacant shops and limits large streets', () => {
  for (const count of [0, 1, 4, 5, 8, 12]) {
    const markup = street(count);
    expect(markup.match(/>Vacant<\/text>/g) ?? []).toHaveLength(Math.max(0, 5 - count));
    expect(markup.match(/preserveAspectRatio="xMidYMax meet"/g)).toHaveLength(
      1 + Math.max(5, Math.min(count, 8)),
    );
  }
});

it('raises metropolitan blocks above hamlets and keeps their geometry when the lighting changes', () => {
  const getFronts = (markup: string) =>
    [...markup.matchAll(/<svg x=".+?" data-storefront=".+?">/g)].map(([svg]) =>
      svg.replace(/ data-window-glow="true"/g, ''),
    );
  const rural = street(8, 'hometownOnly');
  const urban = street(8, 'topLevel');
  const heights = (markup: string) =>
    getFronts(markup).map((svg) => Number(/height="([^"]+)"/.exec(svg)?.[1]));
  expect(Math.max(...heights(urban))).toBeGreaterThan(Math.max(...heights(rural)) + 50);
  expect(new Set(heights(urban)).size).toBeGreaterThanOrEqual(3);
  const night = street(8, 'topLevel', 'night');
  expect(getFronts(night)).toEqual(getFronts(urban));
  expect(night).toContain('#ffd58c');
  expect(night.match(/data-window-glow="true"/g)).toHaveLength(8);
  expect(urban).not.toContain('data-window-glow');
  expect(street(2, 'moonLevel', 'night').match(/data-window-glow="true"/g)).toHaveLength(2);
});
