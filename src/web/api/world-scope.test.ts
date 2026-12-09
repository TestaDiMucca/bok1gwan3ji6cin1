import { expect, it } from 'vitest';
import { worldApiPath, worldBasePath } from './world-scope.ts';
it('scopes API and artwork requests without changing installation endpoints or external URLs', () => {
  expect(worldBasePath('/worlds/default/players')).toBe('/worlds/default');
  expect(worldBasePath('/worlds/../../players')).toBe('');
  expect(worldApiPath('/api/players?letter=A', '/worlds/default/players')).toBe(
    '/api/worlds/default/players?letter=A',
  );
  expect(worldApiPath('/api/artwork/same-id', '/worlds/default/players')).toBe(
    '/api/worlds/default/artwork/same-id',
  );
  for (const path of [
    '/api/worlds',
    '/api/worlds/default/players',
    '/api/health',
    'https://example.test/api/players',
    '/assets/sample.svg',
  ])
    expect(worldApiPath(path, '/worlds/default/players')).toBe(path);
  expect(worldApiPath('/api/players', '/players')).toBe('/api/players');
});
