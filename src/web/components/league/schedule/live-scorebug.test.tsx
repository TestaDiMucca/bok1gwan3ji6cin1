import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { LiveScorebug, ScheduleOuts } from './live-scorebug.tsx';

it('describes base occupancy, outs and the current matchup accessibly', () => {
  const html = renderToStaticMarkup(
    <LiveScorebug
      bases={[true, false, true]}
      outs={1}
      pitcher="Park"
      pitcherEra={3}
      batter="García"
      batterAverage={0.3}
    />,
  );
  expect(html).toContain('aria-label="Runners on first, third"');
  expect(renderToStaticMarkup(<ScheduleOuts outs={1} />)).toContain('aria-label="1 out"');
  expect(html).toContain('Park');
  expect(html).toContain('(3.00)');
  expect(html).toContain('García');
  expect(html).toContain('(.300)');
  expect(html.match(/data-occupied="true"/g)).toHaveLength(2);
});
