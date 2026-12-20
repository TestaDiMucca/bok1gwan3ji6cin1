import { expect, it } from 'vitest';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import type { ExhibitionTeam } from '#models/exhibition';
import { playGame } from './game.ts';

const tuning = {
  ...standardV16,
  v3: { ...standardV16.v3, hothead: { edgeWidth: 2, chance: 1 } },
};

it('records a nonterminal ejection and gives the replacement the same count', () => {
  const { away } = exhibitionFixture;
  const original = away.lineup[0];
  const batter = { ...original, quirks: [{ key: 'hothead' as const, strength: 0.1 }] };
  const fixture = {
    ...exhibitionFixture,
    differentiation: { quirks: true, modifiers: false },
    away: {
      ...away,
      lineup: [batter, ...away.lineup.slice(1)],
      available: { bench: [{ ...original, id: 'replacement' }], relief: [] },
    },
  };
  let found = false;
  for (let seed = 1; seed <= 100 && !found; seed++) {
    const game = playGame({ ...fixture, seed }, exhibitionPitching, tuning, 7);
    for (let step = 0; step < 100; step++) {
      const current = game.next();
      if (current.done) break;
      const { event, position } = current.value;
      if (!('ejection' in event) || !event.ejection || event.play) continue;
      const next = game.next();
      expect(next.done).toBe(false);
      if (next.done) break;
      expect(next.value.event.batterId).toBe('replacement');
      expect(next.value.event.pitch?.countBefore).toEqual(position.count);
      expect(next.value.event.substitutions).toContainEqual(
        expect.objectContaining({
          outgoingId: original.id,
          incomingId: 'replacement',
          reason: 'ejectedPositionPlayer',
        }),
      );
      found = true;
      break;
    }
  }
  expect(found).toBe(true);
});

it('keeps an ejection on the game-ending called strike', () => {
  const base = {
    ...exhibitionFixture,
    differentiation: { quirks: true, modifiers: false },
    rules: { ...exhibitionFixture.rules, regulationInnings: 1 },
  };
  let found = false;
  for (let seed = 1; seed <= 200 && !found; seed++) {
    const fixture = { ...base, seed };
    const frames = [...playGame(fixture, exhibitionPitching, standardV16, 7)];
    const last = frames.at(-1);
    if (!last?.result || last.event.pitch?.outcome !== 'calledStrike') continue;
    const { batting, batterId } = last.event;
    if (
      frames
        .slice(0, -1)
        .some(
          ({ event }) =>
            event.batting === batting &&
            event.batterId === batterId &&
            event.pitch?.outcome === 'calledStrike',
        )
    )
      continue;
    const team = fixture[batting];
    const replay = {
      ...fixture,
      [batting]: {
        ...team,
        lineup: team.lineup.map((player) =>
          player.id === batterId
            ? { ...player, quirks: [{ key: 'hothead' as const, strength: 0.5 }] }
            : player,
        ),
      },
    };
    const actual = [...playGame(replay, exhibitionPitching, tuning, 7)].at(-1);
    expect(actual?.event).toMatchObject({
      ejection: { side: batting, playerId: batterId, role: 'batter' },
      play: last.event.play,
    });
    expect(actual?.result).toBeDefined();
    found = true;
  }
  expect(found).toBe(true);
});

it('replaces an ejected pitcher after ball four and replays deterministically', () => {
  const { home } = exhibitionFixture;
  const original = home.startingPitcher;
  const relief = {
    ...original,
    id: 'replacement-pitcher',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 93 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    differentiation: { quirks: true, modifiers: false },
    home: {
      ...home,
      startingPitcher: { ...original, quirks: [{ key: 'hothead' as const, strength: 1 }] },
      available: { bench: [], relief: [relief] },
    },
  };
  let found = false;
  for (let seed = 1; seed <= 100 && !found; seed++) {
    const input = { ...fixture, seed };
    const frames = [...playGame(input, exhibitionPitching, tuning, 7)];
    const index = frames.findIndex(({ event }) => event.ejection?.role === 'pitcher');
    if (index < 0) continue;
    const event = frames[index].event;
    expect(event.pitch?.outcome).toBe('ball');
    expect(event.pitch?.countBefore.balls).toBe(3);
    expect(event.play?.outcome).toBe('walk');
    expect(frames[index + 1].event.substitutions).toContainEqual(
      expect.objectContaining({
        outgoingId: original.id,
        incomingId: relief.id,
        reason: 'ejectedPitcher',
      }),
    );
    expect(frames[index + 1].event.pitcherId).toBe(relief.id);
    expect([...playGame(input, exhibitionPitching, tuning, 7)]).toEqual(frames);
    found = true;
  }
  expect(found).toBe(true);
});

it('records Manager Hothead after the player ejection in the live event and final result', async () => {
  const { neutralManagerTraits } = await import('#models/league/manager');
  const { managerStrategyTuning } = await import('#data/simulation/managers/strategy');
  const { standardV8 } = await import('#data/simulation/profiles/standard-v8');
  const { strategyPolicy } = await import('#simulation/decisions/managers/strategy/policy');
  const { away } = exhibitionFixture;
  const original = away.lineup[0];
  const batter = { ...original, quirks: [{ key: 'hothead' as const, strength: 0.5 }] };
  const fixture = {
    ...exhibitionFixture,
    seed: 39,
    differentiation: { quirks: true, modifiers: false },
    away: {
      ...away,
      lineup: [batter, ...away.lineup.slice(1)],
      managerQuirks: [{ key: 'hothead' as const, strength: 0.5 }],
      managerQuirkTuning: { hothead: { managerEjectionChance: 1 } },
      managerStrategy: {
        managerId: 'manager',
        managerRevision: 0,
        traits: neutralManagerTraits,
        policy: strategyPolicy(standardV8.lineup, managerStrategyTuning),
        plan: {
          version: 1 as const,
          baseline: 'test',
          managerId: 'manager',
          managerRevision: 0,
          completedGames: 0,
          lineup: [],
          rotation: [],
          nextDue: [],
          changedAt: {},
        },
      } as NonNullable<ExhibitionTeam['managerStrategy']>,
      available: { bench: [{ ...original, id: 'manager-ejection-replacement' }], relief: [] },
    },
    rules: { ...exhibitionFixture.rules, regulationInnings: 1 },
  };
  const forcedEjectionTuning = {
    ...standardV16,
    v3: { ...standardV16.v3, hothead: { edgeWidth: 2, chance: 1 } },
  };
  const frames = [...playGame(fixture, exhibitionPitching, forcedEjectionTuning, 9)];
  const event = frames.find(({ event }) => event.managerEjection)?.event;
  expect(event?.ejection).toMatchObject({ side: 'away', playerId: batter.id });
  expect(event?.managerEjection).toEqual({
    side: 'away',
    managerId: 'manager',
    reason: 'afterPlayerEjection',
  });
  expect(frames.at(-1)?.result?.managerEjections).toContainEqual({
    ...event?.managerEjection,
    sequence: event?.sequence,
    inning: event?.inning,
    batting: event?.batting,
    afterPlateAppearances: expect.any(Number),
  });
  expect([...playGame(fixture, exhibitionPitching, forcedEjectionTuning, 9)]).toEqual(frames);
});

it('hands an ejected manager to the frozen bench coach without inheriting quirks', async () => {
  const { neutralManagerTraits } = await import('#models/league/manager');
  const { managerStrategyTuning } = await import('#data/simulation/managers/strategy');
  const { standardV8 } = await import('#data/simulation/profiles/standard-v8');
  const { strategyPolicy } = await import('#simulation/decisions/managers/strategy/policy');
  const { away } = exhibitionFixture;
  const original = away.lineup[0];
  const batter = { ...original, quirks: [{ key: 'hothead' as const, strength: 0.5 }] };
  const fixture = {
    ...exhibitionFixture,
    seed: 39,
    differentiation: { quirks: true, modifiers: false },
    away: {
      ...away,
      lineup: [batter, ...away.lineup.slice(1)],
      managerQuirks: [{ key: 'hothead' as const, strength: 0.5 }],
      managerQuirkTuning: { hothead: { managerEjectionChance: 1 } },
      managerStrategy: {
        managerId: 'manager',
        managerRevision: 0,
        traits: neutralManagerTraits,
        policy: strategyPolicy(standardV8.lineup, managerStrategyTuning),
        plan: {
          version: 1 as const,
          baseline: 'test',
          managerId: 'manager',
          managerRevision: 0,
          completedGames: 0,
          lineup: [],
          rotation: [],
          nextDue: [],
          changedAt: {},
        },
      } as NonNullable<ExhibitionTeam['managerStrategy']>,
      coaching: {
        bench: {
          id: 'bench-coach',
          name: 'Bench Coach',
          strategy: {
            managerId: null,
            managerRevision: 0,
            traits: { ...neutralManagerTraits, tactics: 1 },
            policy: strategyPolicy(standardV8.lineup, managerStrategyTuning, {
              ...neutralManagerTraits,
              tactics: 1,
            }),
            plan: {
              version: 1 as const,
              baseline: 'coach',
              managerId: null,
              managerRevision: 0,
              completedGames: 0,
              lineup: [],
              rotation: [],
              nextDue: [],
              changedAt: {},
            },
          },
        },
      },
      available: { bench: [{ ...original, id: 'manager-ejection-replacement' }], relief: [] },
    },
    rules: { ...exhibitionFixture.rules, regulationInnings: 1 },
  };
  const forcedEjectionTuning = {
    ...standardV16,
    v3: { ...standardV16.v3, hothead: { edgeWidth: 2, chance: 1 } },
  };
  const frames = [...playGame(fixture, exhibitionPitching, forcedEjectionTuning, 9)];
  const event = frames.find(({ event }) => event.managerEjection)?.event;
  expect(event?.ejection).toMatchObject({ side: 'away', playerId: batter.id });
  expect(event?.managerEjection).toEqual({
    actingCoachId: 'bench-coach',
    actingCoachName: 'Bench Coach',
    side: 'away',
    managerId: 'manager',
    reason: 'afterPlayerEjection',
  });
  expect(frames.at(-1)?.result?.managerEjections).toContainEqual({
    ...event?.managerEjection,
    sequence: event?.sequence,
    inning: event?.inning,
    batting: event?.batting,
    afterPlateAppearances: expect.any(Number),
  });
  expect([...playGame(fixture, exhibitionPitching, forcedEjectionTuning, 9)]).toEqual(frames);
});
