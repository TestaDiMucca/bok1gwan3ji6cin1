import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { rosterSeasonSummaries } from './roster-summary.ts';

it('combines season stints, preserves missing values, and leaves missing players pending', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const insert = db.prepare(
    "INSERT INTO stats_player_totals(season_id,phase,team_id,player_id,batting,pitching,batting_missing,pitching_missing) VALUES('continental-1','regular',?,?,?,?,?,?)",
  );
  insert.run(
    'north-1',
    'person',
    JSON.stringify({ g: 2, ab: 6, h: 2, bb: 1, tb: 3, pa: 7, sf: 0, hbp: 0 }),
    JSON.stringify({ g: 1, gs: 1, outs: 12, er: 1, h: 3, bb: 2 }),
    '{}',
    '{}',
  );
  insert.run(
    'north-2',
    'person',
    JSON.stringify({ g: 1, ab: 4, h: 2, bb: 0, tb: 4, pa: 4, sf: 0, hbp: 0 }),
    JSON.stringify({ g: 1, gs: 0, outs: 3, er: 2, h: 2, bb: 1 }),
    '{"tb":1}',
    '{}',
  );
  const totals = rosterSeasonSummaries(db, 'continental-1');
  expect(totals.get('person')).toMatchObject({
    batting: { games: 3, atBats: 10, hits: 4, totalBases: null },
    pitching: { appearances: 2, starts: 1, outs: 15, earnedRuns: 3, hits: 5, walks: 3 },
  });
  expect(totals.has('missing')).toBe(false);
  const selected = rosterSeasonSummaries(db, 'continental-1', ['person']);
  expect(selected.get('person')).toEqual(totals.get('person'));
  expect(rosterSeasonSummaries(db, 'continental-1', [])).toEqual(new Map());
});
