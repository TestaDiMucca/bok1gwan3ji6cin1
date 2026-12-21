import { expect, it } from 'vitest';
import { buildApp } from '#server/app';

it('serves the public directory and validates filters without editor access', async () => {
  const app = buildApp();
  try {
    expect((await app.inject('/api/players?letter=A')).json()).toEqual({
      letter: 'A',
      entries: [],
      hasNext: false,
    });
    expect((await app.inject('/api/players?letter=all')).json()).toEqual({
      letter: 'all',
      entries: [],
      hasNext: false,
    });
    expect((await app.inject('/api/players?letter=all&unsigned=1')).json()).toMatchObject({
      letter: 'all',
      entries: [],
      hasNext: false,
    });
    for (const query of [
      'letter=AA',
      'letter=a',
      'letter=ALL',
      'page=-1',
      'page=1.5',
      'page=Infinity',
      'unsigned=0',
    ])
      expect((await app.inject(`/api/players?${query}`)).statusCode).toBe(400);
    expect((await app.inject('/api/players/missing')).statusCode).toBe(404);
    expect((await app.inject('/api/players/missing/card')).statusCode).toBe(404);
  } finally {
    await app.close();
  }
});
