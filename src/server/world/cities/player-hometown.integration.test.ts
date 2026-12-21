import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { backfillPlayerDefaults } from '#server/application/management/players/player-directory';
import { fillHometown } from './player-hometown.ts';

it('fills blank hometowns repeatably by population without replacing saved origins', () => {
  const cities = [
    { id: 'large', weight: 90000 },
    { id: 'small', weight: 10000 },
  ];
  let large = 0;
  for (let index = 0; index < 1000; index++) {
    const first: Record<string, unknown> = {};
    const second: Record<string, unknown> = {};
    expect(fillHometown(first, `player-${index}`, cities)).toBe(true);
    fillHometown(second, `player-${index}`, cities);
    expect(second).toEqual(first);
    if (first.hometown === 'large') large++;
    expect(fillHometown(first, `player-${index}`, cities)).toBe(false);
  }
  expect(large).toBeGreaterThan(850);
  expect(large).toBeLessThan(950);
  expect(fillHometown({ hometown: 'historical-unknown' }, 'player', cities)).toBe(false);
  expect(fillHometown({}, 'player', [])).toBe(false);
});

it('fills hometowns through the existing blank-fields action and keeps ratings and explicit interests', () => {
  using db = openLeagueDatabase();
  db.exec(
    "INSERT INTO world_cities(id,name,x,y,population) VALUES('only','Only Town',200,180,3000)",
  );
  const original = { name: 'World Player', traits: { strength: 0.7 }, interests: [] };
  db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)').run(
    'player',
    'batter',
    JSON.stringify(original),
  );
  backfillPlayerDefaults(db);
  const read = () =>
    JSON.parse(String(db.prepare("SELECT player FROM players WHERE id='player'").get()!.player));
  expect(read()).toMatchObject({ ...original, hometown: 'only' });
  expect(backfillPlayerDefaults(db)).toBe(0);
  expect(read().hometown).toBe('only');
});
