import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ParkDiagram } from './diagram.tsx';

it('draws straight anchor segments and labels the outer limit of an open field', () => {
  const markup = renderToStaticMarkup(
    <ParkDiagram
      park={{
        wallDistances: { leftField: 330, centerField: 400, rightField: 350 },
        layout: {
          version: 1,
          generation: 1,
          seed: 'diagram',
          family: 'custom',
          anchors: { leftCenter: 380, rightCenter: 405 },
          foul: { left: 50, right: 60, backstop: 55 },
          backdrop: 'none',
          sections: [
            { from: -45, to: -22.5, type: 'wall', material: 'wood', height: 10 },
            { from: -22.5, to: 45, type: 'open', material: 'neutral' },
          ],
        },
      }}
    />,
  );
  const wall = markup.match(
    /class="park-boundary park-boundary-wall" data-park-material="wood" d="([^"]+)"/,
  )?.[1];
  expect(wall).toBeDefined();
  const points = wall!
    .slice(1)
    .split(' L')
    .map((point) => point.split(' ').map(Number));
  const [x0, y0] = points[0];
  const [x1, y1] = points.at(-1)!;
  expect(points).toHaveLength(33);
  for (const [x, y] of points) {
    expect(y).toBeCloseTo(y0 + ((x - x0) * (y1 - y0)) / (x1 - x0));
  }
  expect(markup).toContain('Wall · Wood');
  expect(markup).toContain('data-park-family="custom"');
  expect(markup).toContain('park-boundary-open');
  expect(markup).toContain('Outer limit of play');
});
