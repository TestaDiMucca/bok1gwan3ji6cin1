import { describe, expect, it } from 'vitest';
import type { LeagueDivision } from '#models/league/league';
import { qualifyPlayoffs, type RegularSeasonDecision } from './qualify-playoffs.ts';

function divisions(...members: string[][]): LeagueDivision[] {
  return members.map((clubs, index) => ({
    id: String(index),
    name: `Division ${index + 1}`,
    teams: clubs.map((id) => ({
      id,
      name: id.toUpperCase(),
      abbreviation: id.toUpperCase(),
      location: id,
    })),
  }));
}

function games(...results: [winner: string, loser: string][]): RegularSeasonDecision[] {
  return results.map(([winnerId, loserId], index) => ({
    winnerId,
    awayId: winnerId,
    homeId: loserId,
    slate: index + 1,
    slot: 1,
  }));
}

function seeds(groups: readonly LeagueDivision[], results: readonly RegularSeasonDecision[]) {
  return qualifyPlayoffs(groups, results, 2000).map(({ team, ...seed }) => ({
    team: team.id,
    ...seed,
  }));
}

describe('playoff qualification', () => {
  it('puts division winners first and allows both wild cards to come from one division', () => {
    const groups = divisions(['a', 'b', 'c', 'x'], ['d', 'y', 'z']);
    const results = games(
      ['a', 'b'],
      ['a', 'c'],
      ['a', 'd'],
      ['b', 'c'],
      ['b', 'x'],
      ['b', 'y'],
      ['c', 'x'],
      ['c', 'z'],
      ['d', 'z'],
    );

    expect(seeds(groups, results)).toEqual([
      { team: 'a', seed: 1, berth: 'division' },
      { team: 'd', seed: 2, berth: 'division' },
      { team: 'b', seed: 3, berth: 'wildCard' },
      { team: 'c', seed: 4, berth: 'wildCard' },
    ]);
  });

  it('uses winning percentage and only adds one wild card for three division winners', () => {
    const groups = divisions(['a', 'b'], ['c', 'd'], ['e', 'f']);
    const results = games(
      ['a', 'b'],
      ['a', 'd'],
      ['d', 'a'],
      ['b', 'd'],
      ['b', 'e'],
      ['b', 'f'],
      ['c', 'd'],
      ['c', 'f'],
      ['e', 'f'],
      ['f', 'b'],
    );

    expect(seeds(groups, results).map(({ team, berth }) => [team, berth])).toEqual([
      ['c', 'division'],
      ['a', 'division'],
      ['e', 'division'],
      ['b', 'wildCard'],
    ]);
  });

  it('settles a two-club division tie by their head-to-head result', () => {
    const groups = divisions(['a', 'b', 'c'], ['d', 'e']);
    const results = games(['a', 'b'], ['c', 'a'], ['b', 'c'], ['d', 'c'], ['d', 'c'], ['d', 'e']);
    expect(seeds(groups, results)[1]).toEqual({
      team: 'a',
      seed: 2,
      berth: 'division',
      tiebreak: 'headToHead',
    });
  });

  it('skips an incomplete three-club head-to-head and restarts the criteria in the smaller tie', () => {
    const groups = divisions(['a', 'x'], ['b', 'y'], ['c', 'z'], ['d', 'w']);
    const results = games(
      ['a', 'b'],
      ['y', 'a'],
      ['a', 'x'],
      ['x', 'a'],
      ['b', 'z'],
      ['b', 'y'],
      ['y', 'b'],
      ['c', 'z'],
      ['c', 'z'],
      ['x', 'c'],
      ['y', 'c'],
      ['d', 'x'],
      ['d', 'x'],
      ['d', 'y'],
      ['d', 'y'],
      ['d', 'y'],
      ['d', 'w'],
    );

    expect(seeds(groups, results)).toEqual([
      { team: 'd', seed: 1, berth: 'division' },
      { team: 'c', seed: 2, berth: 'division', tiebreak: 'division' },
      { team: 'a', seed: 3, berth: 'division', tiebreak: 'headToHead' },
      { team: 'b', seed: 4, berth: 'division', tiebreak: 'headToHead' },
    ]);
  });

  it('adds one earlier game when the clubs are tied over the second half', () => {
    const groups = divisions(['a', 'b'], ['c', 'd']);
    const results = games(
      ['c', 'a'],
      ['d', 'b'],
      ['b', 'a'],
      ['a', 'd'],
      ['c', 'b'],
      ['a', 'b'],
      ['c', 'a'],
      ['b', 'd'],
      ['a', 'd'],
      ['b', 'c'],
    );

    expect(seeds(groups, [...results].reverse())).toContainEqual({
      team: 'a',
      seed: 2,
      berth: 'division',
      tiebreak: 'recent',
    });
  });

  it('draws repeatably for clubs with identical records and recent results', () => {
    const groups = divisions(['a', 'b'], ['c', 'd']);
    const results = games(['a', 'c'], ['b', 'c'], ['d', 'a'], ['d', 'b']);
    const divisionWinner = (seed: number) => qualifyPlayoffs(groups, results, seed)[1];
    const selected = divisionWinner(2000);
    expect(selected.tiebreak).toBe('draw');
    expect(seeds(groups, results)).toEqual(seeds([...groups].reverse(), [...results].reverse()));
    expect(new Set(Array.from({ length: 25 }, (_, seed) => divisionWinner(seed).team.id))).toEqual(
      new Set(['a', 'b']),
    );
  });
});
