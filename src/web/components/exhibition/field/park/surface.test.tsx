import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { exhibitionFixture } from '#fixtures/exhibition';
import { generateParkLayout } from '#data/generation/park-layout';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import { modeledContactDistanceFeet, wallDistanceFeet } from '#helpers/parks/geometry';
import type { FrozenParkContext } from '#models/park';
import type { GamePitchEvent } from '#models/game-result';
import { ParkSurface, parkBoundary, parkLogoPlacement } from './surface.tsx';
import { fieldBases, projectField } from '../field-projection.ts';
import { playTimeline } from '../play-timeline.ts';
vi.mock('#components/portraits/appearance', () => ({
  artworkUrl: (id: string) => `/api/artwork/${id}`,
}));
vi.mock('#components/portraits/sample-mark', () => ({ SampleMark: () => null }));

const park = (leftField = 330, centerField = 400, rightField = 330): FrozenParkContext => ({
  id: 'park',
  revision: 1,
  cityId: 'city',
  city: 'City',
  name: 'Park',
  capacity: 30000,
  tier: 'earth',
  quirks: [],
  wallDistances: { leftField, centerField, rightField },
  policy: parkEffectPolicy,
});

it('keeps uniform park walls convex through center field without a pinch', () => {
  for (const feet of [250, 330, 400, 500]) {
    for (const inset of [-0.025, 0, 0.035]) {
      const points = parkBoundary(park(feet, feet, feet), inset);
      for (let index = 1; index < points.length - 1; index++) {
        const [before, current, after] = points.slice(index - 1, index + 2);
        const turn =
          (current.x - before.x) * (after.y - current.y) -
          (current.y - before.y) * (after.x - current.x);
        expect(turn).toBeGreaterThan(0);
      }
    }
  }
});

it('keeps the warning track and wall visible after compressing the largest fields', () => {
  for (const context of [park(500, 500, 500), park(), park(250, 250, 250), park(500, 400, 250)]) {
    const wall = parkBoundary(context);
    const grass = parkBoundary(context, 0.035);
    const outer = parkBoundary(context, -0.025);
    for (const [index, point] of wall.entries()) {
      expect(Math.hypot(point.x - grass[index].x, point.y - grass[index].y)).toBeCloseTo(9.1);
      expect(Math.hypot(point.x - outer[index].x, point.y - outer[index].y)).toBeCloseTo(6.5);
    }
  }
});

it('projects the fence and fly-ball endpoint to the same point at every sampled direction', () => {
  for (const context of [park(), park(300, 375, 350), park(500, 500, 500), park(250, 250, 250)]) {
    const points = parkBoundary(context);
    for (const [index, point] of points.entries()) {
      const angle = -Math.PI / 4 + ((index / 64) * Math.PI) / 2;
      const direction = { x: Math.sin(angle), y: Math.cos(angle) };
      const radius =
        wallDistanceFeet(context.wallDistances, direction) /
        wallDistanceFeet(context.policy.neutralWalls, direction);
      const contact = {
        x: direction.x * radius,
        y: direction.y * radius,
        kind: 'flyBall' as const,
        launchAngle: 30,
      };
      const event: GamePitchEvent = {
        sequence: 1,
        inning: 1,
        batting: 'away',
        batterId: 'b',
        contact,
        pitch: {
          kind: 'fastball',
          velocity: 90,
          x: 0,
          y: 0,
          countBefore: { balls: 0, strikes: 0 },
          outcome: 'inPlay',
        },
      };
      expect(playTimeline(event).ball.steps.at(-1)?.point).toEqual(point);
      expect(modeledContactDistanceFeet(contact, context)).toBeCloseTo(
        wallDistanceFeet(context.wallDistances, direction),
      );
      expect(point.x).toBeGreaterThan(0);
      expect(point.x).toBeLessThan(640);
      expect(point.y).toBeGreaterThan(55);
    }
  }
});

it('keeps the infield fixed and high flight arcs inside the camera', () => {
  expect(fieldBases[1]).toEqual({ x: 409.065, y: 372.9 });
  expect(projectField({ x: 0, y: 0 })).toEqual({ x: 320, y: 434 });
  const timeline = playTimeline({
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: 'b',
    pitch: {
      kind: 'fastball',
      velocity: 90,
      x: 0,
      y: 0,
      countBefore: { balls: 0, strikes: 0 },
      outcome: 'inPlay',
    },
    contact: { x: 0, y: 0.8, kind: 'flyBall', launchAngle: 80 },
  });
  expect(timeline.ball.steps.at(-1)?.control?.y).toBeGreaterThanOrEqual(60);
  expect(timeline.ball.steps.at(-1)?.point).toEqual(projectField({ x: 0, y: 0.8 }));
});

it('keeps the default outline and uses home artwork as a monotone mask', () => {
  const home = { ...exhibitionFixture.home, logoId: 'home-logo' };
  const baseline = renderToStaticMarkup(
    <svg>
      <ParkSurface home={home} />
    </svg>,
  );
  expect(baseline).toContain('M96 245Q343 64 592 245V229Q343 48 96 229Z');
  expect(baseline).toContain('/api/artwork/home-logo');
  expect(baseline).toContain('mask-type:luminance');
  expect(baseline).toContain(`data-home-team="${home.id}"`);
  const changed = renderToStaticMarkup(
    <svg>
      <ParkSurface context={park(300)} home={home} />
    </svg>,
  );
  expect(changed).not.toContain('M96 245Q343 64 592 245V229Q343 48 96 229Z');
  expect(changed).toContain('/api/artwork/home-logo');
});

it('keeps the home mark on grass even when the smallest outfield has no room', () => {
  expect(parkLogoPlacement(park(250, 250, 250))).toMatchObject({ infield: true });
  expect(parkLogoPlacement(park())).toMatchObject({ infield: false });
  expect(parkLogoPlacement()).toMatchObject({ infield: false });
  const compact = renderToStaticMarkup(
    <svg>
      <ParkSurface context={park(250, 250, 250)} home={exhibitionFixture.home} />
    </svg>,
  );
  expect(compact.indexOf('field-home-logo')).toBeGreaterThan(compact.indexOf('M321 419'));
});

it('renders saved backdrops independently of physical boundary type', () => {
  const context = park();
  const layout = {
    ...generateParkLayout('backdrop', 'earth', 'wooden', context.wallDistances),
    legacyWalls: true as const,
    backdrop: 'trees' as const,
    sections: [{ from: -45, to: 45, type: 'wall' as const, material: 'wood' as const, height: 12 }],
  };
  const render = (backdrop: 'trees' | 'none') =>
    renderToStaticMarkup(
      <svg>
        <ParkSurface
          context={{ ...context, layout: { ...layout, backdrop } }}
          home={exhibitionFixture.home}
        />
      </svg>,
    );
  expect(render('trees')).toContain('field-trees');
  expect(render('trees')).toContain('field-physical-wall');
  expect(render('trees')).toContain('data-park-material="wood"');
  expect(render('trees')).toContain('data-park-family="wooden"');
  expect(render('none')).not.toContain('field-trees');
});

it('shows a roof only when the frozen park is domed', () => {
  const context = { ...park(), layout: generateParkLayout('roof', 'earth', 'wooden') };
  const render = (domed: boolean) =>
    renderToStaticMarkup(
      <svg>
        <ParkSurface
          context={{ ...context, quirks: domed ? [{ key: 'domed', strength: 1 }] : [] }}
          home={exhibitionFixture.home}
        />
      </svg>,
    );
  expect(render(true)).toContain('park-roof');
  expect(render(false)).not.toContain('park-roof');
});

it('shows grass through the open extension without a fence or warning track', () => {
  const context = park();
  const layout = {
    ...generateParkLayout('open', 'moon', 'wooden', context.wallDistances),
    backdrop: 'none' as const,
    sections: [{ from: -45, to: 45, type: 'open' as const, material: 'neutral' as const }],
  };
  const markup = renderToStaticMarkup(
    <svg>
      <ParkSurface context={{ ...context, layout }} home={exhibitionFixture.home} />
    </svg>,
  );
  expect(markup).toContain('field-grass');
  expect(markup).not.toMatch(/field-(physical-wall|fence|warning-track)/);
});
