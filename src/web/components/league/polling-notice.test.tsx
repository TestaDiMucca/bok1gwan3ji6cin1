import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { PollingNotice } from '#components/league/polling-notice';

const connection = vi.hoisted(() => ({ stale: false }));
vi.mock('#hooks/use-site-connection', () => ({
  useSiteConnection: () => connection,
}));

beforeEach(() => {
  connection.stale = false;
});

it('shows a page notice only when the site notice is absent', () => {
  const notice = <PollingNotice stale retry={() => {}} />;
  expect(renderToStaticMarkup(notice)).toContain('role="status"');
  connection.stale = true;
  expect(renderToStaticMarkup(notice)).toBe('');
  expect(renderToStaticMarkup(<PollingNotice global stale retry={() => {}} />)).toContain(
    'role="status"',
  );
});
