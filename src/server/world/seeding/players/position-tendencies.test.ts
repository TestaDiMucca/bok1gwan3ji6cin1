import { expect, it } from 'vitest';
import { generateDraftPlayer, generateRoster } from './roster.ts';

it('generates the same balanced batter at a position regardless of lineup slot', () => {
  const roster = generateRoster({ teamId: 'slot-test', seed: 42, style: 'balanced' });
  for (const player of roster.lineup) {
    const draft = generateDraftPlayer({
      id: player.id,
      seed: 42,
      role: 'batter',
      position: player.position,
    });
    expect(player.battingProfile).toEqual(draft.battingProfile);
    expect(player.traits).toEqual(draft.traits);
  }
});

it('nudges generated bats and athletic traits while retaining overlapping individual results', () => {
  const samples = (position: 'C' | '1B' | 'SS' | 'CF') =>
    Array.from({ length: 500 }, (_, index) =>
      generateDraftPlayer({ id: `position-${index}`, seed: 42, role: 'batter', position }),
    );
  const [catchers, first, short, center] = [
    samples('C'),
    samples('1B'),
    samples('SS'),
    samples('CF'),
  ];
  const mean = (values: readonly number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length;
  const speed = (players: typeof first) => players.map((p) => p.traits?.speed ?? 0);
  const power = (players: typeof first) => players.map((p) => p.battingProfile?.power ?? 0);
  const contact = (players: typeof first) => players.map((p) => p.battingProfile?.contact ?? 0);
  expect(mean(speed(center))).toBeGreaterThan(mean(speed(catchers)) + 0.12);
  expect(mean(power(first))).toBeGreaterThan(mean(power(short)) + 0.08);
  expect(mean(contact(short))).toBeGreaterThan(mean(contact(first)) + 0.02);
  expect(Math.max(...speed(catchers))).toBeGreaterThan(Math.min(...speed(center)));
});
