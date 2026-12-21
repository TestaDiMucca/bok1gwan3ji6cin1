import { expect, it } from 'vitest';
import { playerGeneration } from '#data/generation/player-tuning';
import { randomFor } from '#helpers/generation/selection';
import {
  generateDraftPlayer,
  generatePlayerTraits,
  generateReserves,
  generateRoster,
} from './roster.ts';
import { validatePlayerProfile } from '#server/application/management/players/rosters';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { generateQuirks } from '#simulation/differentiation/quirks';

it('uses independent deterministic rare draws for elevated traits and both secondary roles', () => {
  const ids = Array.from({ length: 20_000 }, (_, index) => `rare-${index}`);
  const rare = (suffix: string, chance: number) =>
    ids.filter((id) => randomFor(42, `${id}/${suffix}`)() < chance);
  const elevated = rare('elevated-traits', playerGeneration.elevatedTraitsChance);
  const pitchers = rare('two-way-pitching', playerGeneration.twoWayChance);
  const hitters = rare('two-way-batting', playerGeneration.twoWayChance);
  expect(elevated.length).toBeGreaterThan(200);
  expect(elevated.length).toBeLessThan(600);
  expect(pitchers.length).toBeGreaterThan(5);
  expect(pitchers.length).toBeLessThan(50);
  expect(hitters.length).toBeGreaterThan(5);
  expect(hitters.length).toBeLessThan(50);
  for (const id of elevated.slice(0, 10)) {
    const rating = randomFor(42, `${id}/ratings/strength`);
    const baseline =
      Math.round(Math.max(-0.8, Math.min(0.8, (rating() + rating() - 1) * 0.65)) * 100) / 100;
    expect(generatePlayerTraits(42, id).strength).toBe(
      Math.min(1, Math.round((baseline + playerGeneration.elevatedTraitsBonus) * 100) / 100),
    );
  }
  for (const [id, role] of [
    [pitchers[0], 'batter'],
    [hitters[0], 'pitcher'],
  ] as const) {
    const player = generateDraftPlayer({ id, seed: 42, role });
    expect(player.twoWay?.role).toBe(role === 'batter' ? 'pitcher' : 'batter');
    expect(generateDraftPlayer({ id, seed: 42, role })).toEqual(player);
    using db = openLeagueDatabase();
    const saved = validatePlayerProfile(db, id, role, { ...player });
    expect(saved.twoWay).toEqual(player.twoWay);
    const edited = validatePlayerProfile(db, id, role, { ...saved, twoWay: undefined }, saved);
    expect(edited.twoWay).toEqual(player.twoWay);
  }
  const dh = hitters.filter((id) => {
    const player = generateDraftPlayer({ id, seed: 42, role: 'pitcher' });
    return player.twoWay?.role === 'batter' && player.twoWay.position === 'DH';
  });
  expect(dh.length).toBeGreaterThan(hitters.length / 2);
});

it('generates some seeded lineups without a dedicated DH while keeping eight fielding positions covered', () => {
  const rosterFor = (seed: number) =>
    generateRoster({ teamId: 'dh-generation', seed, style: 'balanced' });
  const rosters = Array.from({ length: 100 }, (_, seed) => rosterFor(seed));
  const withoutDh = rosters
    .map((roster, seed) => ({ roster, seed }))
    .filter(({ roster }) => !roster.lineup.some(({ position }) => position === 'DH'));

  expect(withoutDh.length).toBeGreaterThan(0);
  expect(withoutDh.length).toBeLessThan(rosters.length);
  for (const { roster, seed } of withoutDh) {
    const positions = roster.lineup.map(({ position }) => position);
    expect(positions).toHaveLength(9);
    expect(new Set(positions).size).toBe(8);
    expect(rosterFor(seed)).toEqual(roster);
  }
});

it('uses the Moon two-way generation chance without changing other classifications', () => {
  const teamId = 'moon-two-way';
  const seed = Array.from({ length: 10_000 }, (_, value) => value).find((candidate) => {
    const draw = randomFor(candidate, `${teamId}-b1/two-way-pitching`)();
    return draw >= playerGeneration.twoWayChance && draw < playerGeneration.moonTwoWayChance;
  });
  expect(seed).toBeDefined();
  const baseline = generateRoster({ teamId, seed: seed!, style: 'balanced' });
  expect(generateRoster({ teamId, seed: seed!, style: 'balanced', classification: 'sun' })).toEqual(
    baseline,
  );
  expect(
    generateRoster({ teamId, seed: seed!, style: 'balanced', classification: 'earth' }),
  ).toEqual(baseline);
  expect(baseline.lineup[0].twoWay).toBeUndefined();
  expect(
    generateRoster({ teamId, seed: seed!, style: 'balanced', classification: 'moon' }).lineup[0]
      .twoWay?.role,
  ).toBe('pitcher');
});

it('uses the Moon two-way chance for bullpen pitchers too', () => {
  const teamId = 'moon-bullpen-two-way';
  const id = `${teamId}-p6`;
  const seed = Array.from({ length: 10_000 }, (_, value) => value).find((candidate) => {
    const draw = randomFor(candidate, `${id}/two-way-batting`)();
    return draw >= playerGeneration.twoWayChance && draw < playerGeneration.moonTwoWayChance;
  });
  expect(seed).toBeDefined();
  const options = { teamId, seed: seed!, style: 'balanced' as const };
  expect(generateReserves(options).bullpen[0].twoWay).toBeUndefined();
  expect(generateReserves({ ...options, classification: 'moon' }).bullpen[0].twoWay?.role).toBe(
    'batter',
  );
});

it('keeps roster two-way profiles at the configured draw even when Full TWP is drawn', () => {
  let replacedQuirks = 0;
  for (let seed = 0; seed < 40; seed++) {
    for (const classification of ['sun', 'moon'] as const) {
      const roster = generateRoster({
        teamId: 'two-way-rate',
        seed,
        style: 'balanced',
        classification,
      });
      const chance =
        classification === 'moon'
          ? playerGeneration.moonTwoWayChance
          : playerGeneration.twoWayChance;
      for (const [role, players] of [
        ['batter', [...roster.lineup, ...roster.bench]],
        ['pitcher', [...roster.rotation, ...roster.bullpen]],
      ] as const) {
        for (const player of players) {
          const suffix = role === 'batter' ? 'pitching' : 'batting';
          const assigned = randomFor(seed, `${player.id}/two-way-${suffix}`)() < chance;
          expect(Boolean(player.twoWay)).toBe(assigned);
          if (!assigned) expect(player.quirks?.some(({ key }) => key === 'fullTwp')).toBe(false);
        }
      }
      if (classification === 'sun') {
        for (const [role, players] of [
          ['batter', roster.lineup],
          ['pitcher', roster.rotation],
        ] as const) {
          replacedQuirks += players.filter(
            (player) =>
              !player.twoWay &&
              generateQuirks(seed, player.id, role).some(({ key }) => key === 'fullTwp'),
          ).length;
        }
      }
    }
  }
  expect(replacedQuirks).toBeGreaterThan(0);
});

it('varies bench position depth by club style and keeps batting-hand mixes seeded per club', () => {
  const styles = ['balanced', 'contact', 'power', 'groundBall', 'strikeout'] as const;
  const rosters = new Map(
    styles.map((style) => [style, generateRoster({ teamId: `style-${style}`, seed: 91, style })]),
  );
  const benchPositions = (style: (typeof styles)[number]) =>
    rosters.get(style)!.bench.map(({ position }) => position);

  expect(benchPositions('balanced')).toEqual(['C', 'SS', 'CF', '1B']);
  expect(benchPositions('contact')).toEqual(['C', 'SS', '2B', 'CF']);
  expect(benchPositions('power')).toEqual(['C', 'SS', 'RF', '1B']);
  expect(benchPositions('groundBall')).toEqual(['C', 'SS', 'CF', '3B']);
  expect(benchPositions('strikeout')).toEqual(['C', '2B', 'CF', '1B']);

  const battingHands = (teamId: string) => {
    const roster = generateRoster({ teamId, seed: 91, style: 'balanced' });
    return [...roster.lineup, ...roster.bench].map(({ bats }) => bats);
  };
  expect(battingHands('handedness-one')).toEqual(battingHands('handedness-one'));
  expect(battingHands('handedness-one')).not.toEqual(battingHands('handedness-two'));
});
