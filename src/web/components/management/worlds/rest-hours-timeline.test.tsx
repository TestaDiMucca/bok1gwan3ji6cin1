import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { RestHoursTimeline } from './rest-hours-timeline.tsx';

it('shows daytime and overnight rest intervals on a 24-hour UTC timeline', () => {
  const daytime = renderToStaticMarkup(
    createElement(RestHoursTimeline, { start: '08:00', end: '12:00' }),
  );
  expect(daytime).toContain('Rest hours from 08:00 to 12:00 UTC');
  expect(daytime.match(/class="rest-hours-window"/g)).toHaveLength(1);

  const overnight = renderToStaticMarkup(
    createElement(RestHoursTimeline, { start: '22:00', end: '06:00' }),
  );
  expect(overnight).toContain('Rest hours from 22:00 to 06:00 UTC');
  expect(overnight.match(/class="rest-hours-window"/g)).toHaveLength(2);
  expect(overnight).toContain('width:25%');
});
