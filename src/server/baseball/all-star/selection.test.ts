import { expect, it } from 'vitest';
import type { AvailablePitcher, LineupPlayer, Position } from '#models/exhibition';
import { legalAllStarCard, selectAllStars, type AllStarCandidate } from './selection.ts';

const positions: Position[] = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
function pool(): AllStarCandidate[] {
  return ([0, 1] as const).flatMap((side) => [
    ...[...positions, 'C', 'LF', 'RF', 'SS'].map((position, i) => {
      const id = `${side}-b-${i}`;
      return {
        id,
        side,
        bat: { id, position } as LineupPlayer,
        batting: 20 - i,
        fielding: 0,
        pitching: null,
        outs: 0,
        available: true,
      };
    }),
    ...Array.from({ length: 9 }, (_, i) => {
      const id = `${side}-p-${i}`;
      return {
        id,
        side,
        arm: { id } as AvailablePitcher,
        batting: null,
        fielding: null,
        pitching: 20 - i,
        outs: 100 - i,
        available: true,
      };
    }),
  ]);
}

it('selects distinct legal cards and replaces unavailable selections', () => {
  const candidates = pool();
  const original = selectAllStars(candidates, true);
  const ids = original.flatMap((c) => [...c.batters, ...c.pitchers]);
  expect(new Set(ids).size).toBe(40);
  expect(original.every((c) => legalAllStarCard(c, true))).toBe(true);
  expect(original[0].pitchers[0]).toBe('0-p-0');
  const injured = candidates.map((p) => (p.id === '0-b-0' ? { ...p, available: false } : p));
  const active = selectAllStars(injured, true, true, new Set(ids));
  expect(active.flatMap((c) => [...c.batters, ...c.pitchers])).not.toContain('0-b-0');
  expect(active.every((c) => legalAllStarCard(c, true))).toBe(true);
  expect(new Set(active.flatMap((c) => [...c.batters, ...c.pitchers])).size).toBe(40);
  expect(selectAllStars([...candidates].reverse(), true)).toEqual(original);
});

it('requires two pitchers and a complete field without a DH', () => {
  const candidates = pool().filter((p) => !p.arm || (p.side === 0 && p.id.endsWith('0')));
  const cards = selectAllStars(candidates, false);
  expect(cards.every((c) => legalAllStarCard(c, false))).toBe(false);
  expect(cards.every((c) => c.field.DH === undefined)).toBe(true);
});

it('starts a rested pitcher and excludes missing scouting evidence', () => {
  const candidates = pool().map((p) =>
    p.id === '0-p-0'
      ? { ...p, startReady: false }
      : p.id === '0-p-1'
        ? { ...p, pitching: null }
        : p,
  );
  const cards = selectAllStars(candidates, true, true);
  expect(cards[0].pitchers[0]).toBe('0-p-2');
  expect(cards.flatMap((c) => c.pitchers)).not.toContain('0-p-1');
});

it('uses secondary positions without assigning a two-way player twice', () => {
  const candidates = pool().map((p) => {
    if (p.id === '0-b-0')
      return {
        ...p,
        bat: { ...p.bat!, position: '1B', secondaryPositions: ['C'] } as LineupPlayer,
      };
    if (p.id === '0-b-9') return { ...p, arm: { id: p.id } as AvailablePitcher, pitching: 100 };
    return p;
  });
  const cards = selectAllStars(candidates, true);
  const ids = cards.flatMap((c) => [...c.batters, ...c.pitchers]);
  expect(cards.every((c) => legalAllStarCard(c, true))).toBe(true);
  expect(new Set(ids).size).toBe(ids.length);
});

it('preserves a scarce two-way pitcher when another catcher can field', () => {
  const candidates = pool()
    .filter((p) => !p.arm || ['0-p-0', '1-p-0', '1-p-1'].includes(p.id))
    .map((p) =>
      p.id === '0-b-0' ? { ...p, arm: { id: p.id } as AvailablePitcher, pitching: 99 } : p,
    );
  const cards = selectAllStars(candidates, true);
  expect(cards.every((c) => legalAllStarCard(c, true))).toBe(true);
  expect(cards.flatMap((c) => c.pitchers)).toContain('0-b-0');
  expect(cards.flatMap((c) => c.batters)).not.toContain('0-b-0');
});
