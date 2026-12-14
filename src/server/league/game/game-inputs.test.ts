import { expect, it } from 'vitest';
import { standardLineupPolicy } from '#data/simulation/lineup-policy';
import { createPlayback } from '#server/games/playback';
import { generateLeague } from '#server/seeding/league';
import { simulateGame } from '#simulation/game';
import { randomFor } from '#helpers/generation/selection';
import { chooseGameModifier } from '#simulation/differentiation/game-modifiers';
import { leagueGameInputs } from './game-inputs.ts';
import { startingCard } from './starting-card.ts';
import type { StaffTuning } from '#simulation/models/manager-policy';

const league = generateLeague({ seed: 2019, preset: 'short' });
const [away, home] = league.rosters;
const leagueGame = {
  away: { roster: away, gameNumber: 3 },
  home: { roster: home, gameNumber: 5 },
  seed: 2019,
  phase: 'regular',
  tuningProfile: 'standard-v4',
  engine: 4,
  rules: { ...league.season.rules, designatedHitter: false },
} as const;

it.each([true, false])(
  'fits trained secondary coverage after a roster assignment (DH=%s)',
  (dh) => {
    const catcher = away.lineup.find(({ position }) => position === 'C')!;
    const replacement = {
      ...catcher,
      position: 'SS' as const,
      secondaryPositions: ['C' as const],
      trainedPositions: ['SS' as const, 'C' as const],
    };
    const roster = {
      ...away,
      lineup: away.lineup.map((player) => (player.id === catcher.id ? replacement : player)),
    };
    const card = startingCard(roster, 0, dh, new Map());
    expect(card.lineup).toHaveLength(9);
    expect(card.lineup.find(({ id }) => id === replacement.id)?.position).toBe('C');
    expect(new Set(card.lineup.map(({ position }) => position)).size).toBe(9);
    expect(replacement.position).toBe('SS');
  },
);

it('fits eight non-DH slots and rejects missing trained coverage', () => {
  const lineup = away.lineup.filter(({ position }) => position !== 'DH');
  const catcher = lineup.find(({ position }) => position === 'C')!;
  const replacement = {
    ...catcher,
    position: 'SS' as const,
    trainedPositions: ['SS' as const, 'C' as const],
  };
  const roster = {
    ...away,
    bench: [],
    lineup: lineup.map((player) => (player.id === catcher.id ? replacement : player)),
  };
  expect(
    startingCard(roster, 0, false, new Map()).lineup.find(({ id }) => id === replacement.id)
      ?.position,
  ).toBe('C');
  const ineligible = {
    ...roster,
    lineup: roster.lineup.map((player) =>
      player.id === replacement.id
        ? { ...player, trainedPositions: ['SS' as const], secondaryPositions: [] }
        : player,
    ),
  };
  expect(() => startingCard(ineligible, 0, false, new Map())).toThrow(/eligible starting lineup/);
});

it('selects and freezes a rare modifier only for eligible new games', () => {
  const seed = Array.from({ length: 100 }, (_, value) => value).find(
    (value) => randomFor(value, 'game-modifier/gate')() < 0.1,
  )!;
  const request = { ...leagueGame, seed, engine: 7, tuningProfile: 'standard-v8' } as const;
  const input = leagueGameInputs(request);
  expect(input.fixture.gameModifier).toBeDefined();
  expect(input.fixture.gameModifier).toEqual(
    chooseGameModifier(input.fixture, input.tuning.gameModifiers),
  );
  expect(leagueGameInputs(request).fixture).toEqual(input.fixture);
  expect(leagueGameInputs({ ...request, engine: 6 }).fixture.gameModifier).toBeUndefined();
  expect(
    leagueGameInputs({ ...request, tuningProfile: 'standard-v7' }).fixture.gameModifier,
  ).toBeUndefined();
});

it('freezes selected starters and builds legal DH and non-DH lineups', () => {
  const { fixture } = leagueGameInputs(leagueGame);
  expect(fixture.park).toBe(home.park);
  for (const [side, starter] of [
    ['away', away.rotation[2]],
    ['home', home.rotation[4]],
  ] as const) {
    const club = fixture[side];
    expect(club.startingPitcher.id).toBe(starter.id);
    expect(club.lineup).toHaveLength(9);
    expect(
      club.lineup
        .slice(0, 8)
        .map(({ position }) => position)
        .sort(),
    ).toEqual(['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'].sort());
    expect(club.lineup[8]).toMatchObject({ id: starter.id, position: 'P' });
  }

  const dh = leagueGameInputs({
    ...leagueGame,
    rules: { ...leagueGame.rules, designatedHitter: true },
  });
  for (const [side, roster] of [
    ['away', away],
    ['home', home],
  ] as const) {
    expect(dh.fixture[side].lineup).toHaveLength(9);
    expect(dh.fixture[side].lineup.filter(({ position }) => position === 'DH')).toHaveLength(1);
    expect(
      dh.fixture[side].lineup
        .filter(({ position }) => position !== 'DH')
        .map(({ position }) => position)
        .sort(),
    ).toEqual(['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'].sort());
    expect(roster.lineup).toHaveLength(9);
  }
  const legacy = leagueGameInputs({ ...leagueGame, engine: 3, tuningProfile: 'standard-v3' });
  expect(legacy.fixture.away.lineup.filter(({ position }) => position === 'DH')).toHaveLength(1);
  expect(legacy.fixture.home.lineup.filter(({ position }) => position === 'DH')).toHaveLength(1);
});

it('selects a legal DH from a field-only roster and keeps a pitcher slot in non-DH play', () => {
  const fieldOnly = {
    ...away,
    lineup: away.lineup.map((player) =>
      player.position === 'DH' ? { ...player, position: 'CF' as const } : player,
    ),
  };
  const request = {
    ...leagueGame,
    away: { ...leagueGame.away, roster: fieldOnly },
  };
  const withDh = leagueGameInputs({
    ...request,
    rules: { ...leagueGame.rules, designatedHitter: true },
  }).fixture.away.lineup;
  expect(withDh.filter(({ position }) => position === 'DH')).toHaveLength(1);
  expect(
    withDh
      .filter(({ position }) => position !== 'DH')
      .map(({ position }) => position)
      .sort(),
  ).toEqual(['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'].sort());

  const withoutDh = leagueGameInputs({
    ...request,
    engine: 4,
    rules: { ...leagueGame.rules, designatedHitter: false },
  }).fixture.away.lineup;
  expect(withoutDh).toHaveLength(9);
  expect(withoutDh.at(-1)).toMatchObject({ position: 'P' });
  expect(
    withoutDh
      .slice(0, 8)
      .map(({ position }) => position)
      .sort(),
  ).toEqual(['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'].sort());
});

it('uses the frozen pitcher in the batting order and the same game box across restart', () => {
  const input = leagueGameInputs(leagueGame);
  const running = createPlayback({ ...input, engine: 4 });
  const resumed = createPlayback(JSON.parse(JSON.stringify({ ...input, engine: 4 })));
  for (let cursor = 0; cursor < 60; cursor++) expect(resumed.advance()).toEqual(running.advance());
  expect(JSON.stringify(resumed.snapshot())).toBe(JSON.stringify(running.snapshot()));

  const result = simulateGame(input.fixture, input.pitchers, input.tuning, 4);
  for (const side of ['away', 'home'] as const) {
    const { lineup, startingPitcher } = input.fixture[side];
    const appearances = result.plays.filter(({ batting }) => batting === side);
    expect(appearances.slice(0, 9).map(({ batterId }) => batterId)).toEqual(
      lineup.map(({ id }) => id),
    );
    expect(result[side].batting[8].playerId).toBe(startingPitcher.id);
    expect(result[side].details?.batting[startingPitcher.id]?.plateAppearances).toBeGreaterThan(0);
    expect(result[side].pitching.pitches).toBeGreaterThan(0);
  }
});

it('freezes a qualified reserve at catcher and skips an injured rotation slot in the new engine', () => {
  const catcher = away.lineup.find(({ position }) => position === 'C')!;
  const injuredStarter = away.rotation[2];
  const injuredList = [catcher, injuredStarter].map((player) => ({ ...player, gamesRemaining: 2 }));
  const input = leagueGameInputs({
    ...leagueGame,
    engine: 5,
    tuningProfile: 'standard-v5',
    away: { ...leagueGame.away, roster: { ...away, injuredList } },
  });
  const club = input.fixture.away;
  expect(club.lineup.find(({ position }) => position === 'C')?.id).toBe(away.bench[0].id);
  expect(club.startingPitcher.id).toBe(away.rotation[3].id);
  expect(club.lineup[8].id).toBe(club.startingPitcher.id);
  expect(JSON.stringify(club)).not.toContain(injuredStarter.id);
  expect(club.available?.bench.some(({ id }) => id === catcher.id)).toBe(false);
});

it('freezes the profile ground-ball tendency for an emergency position-player starter', () => {
  const injuredList = [...away.rotation, ...away.bullpen].map((player) => ({
    ...player,
    gamesRemaining: 2,
  }));
  const input = leagueGameInputs({
    ...leagueGame,
    engine: 7,
    tuningProfile: 'standard-v16',
    away: { ...leagueGame.away, roster: { ...away, injuredList } },
  });

  const staff = input.tuning.staff as StaffTuning | undefined;
  expect(staff?.emergencyPositionPlayerGroundBallTendency).toBe(-0.4);
  expect(input.fixture.away.startingPitcher.pitchingProfile?.groundBallTendency).toBe(-0.4);
});

it('uses a legal emergency defensive assignment and lets only the short club decline the DH', () => {
  const starters = away.lineup.filter(({ position }) => position !== 'DH');
  const catcher = starters.find(({ position }) => position === 'C')!;
  const outfielder = starters.find(({ position }) => position === 'RF')!;
  const bench = [
    { ...outfielder, id: 'reserve-catcher', position: 'C' as const, secondaryPositions: [] },
  ];
  const injuredList = [catcher, away.lineup.find(({ position }) => position === 'DH')!].map(
    (player) => ({ ...player, gamesRemaining: 2 }),
  );
  const inputs = leagueGameInputs({
    ...leagueGame,
    engine: 7,
    tuningProfile: 'standard-v5',
    rules: { ...leagueGame.rules, designatedHitter: true },
    away: { ...leagueGame.away, roster: { ...away, bench, injuredList } },
  });
  expect(inputs.pregameForfeit).toBeUndefined();
  expect(inputs.fixture.away.lineup).toHaveLength(9);
  expect(inputs.fixture.away.lineup[8]).toMatchObject({ position: 'P', id: away.rotation[2].id });
  expect(inputs.fixture.home.lineup.some(({ position }) => position === 'DH')).toBe(true);
  expect(
    simulateGame(inputs.fixture, inputs.pitchers, inputs.tuning, 7).away.fielding?.some(
      ({ position }) => position === 'P',
    ),
  ).toBe(true);
});

it('picks both healthy pitchers before matching hands and reopens the frozen card unchanged', () => {
  const rightFielder = away.lineup.find(({ position }) => position === 'RF')!;
  const lineup = away.lineup.map((player) => ({
    ...player,
    bats: player.id === rightFielder.id ? ('right' as const) : ('switch' as const),
    ...(player.id === rightFielder.id && {
      twoWay: {
        role: 'pitcher' as const,
        repertoire: away.rotation[0].repertoire,
        pitchingProfile: { whiff: -0.3, groundBallTendency: 0 },
      },
    }),
  }));
  const leftReserve = { ...rightFielder, id: 'platoon-reserve', bats: 'left' as const };
  const rotation = home.rotation.map((player, slot) => ({
    ...player,
    throws: slot === 4 ? ('left' as const) : ('right' as const),
  }));
  const fixtureInput = {
    ...leagueGame,
    engine: 7,
    tuningProfile: 'standard-v5',
    lineupPolicy: standardLineupPolicy,
    away: { ...leagueGame.away, roster: { ...away, lineup, bench: [leftReserve] } },
    home: { ...leagueGame.home, roster: { ...home, rotation } },
  } as const;
  const original = leagueGameInputs(fixtureInput);
  expect(original.fixture.away.lineup.find(({ position }) => position === 'RF')?.id).toBe(
    rightFielder.id,
  );

  const altered = leagueGameInputs({
    ...fixtureInput,
    home: {
      ...fixtureInput.home,
      roster: { ...fixtureInput.home.roster, injuredList: [{ ...rotation[4], gamesRemaining: 3 }] },
    },
  });
  expect(altered.fixture.away.openingChanges).toEqual([
    expect.objectContaining({
      reason: 'matchup',
      player: { id: leftReserve.id, name: leftReserve.name },
    }),
  ]);
  expect(altered.fixture.away.available?.relief.some(({ id }) => id === rightFielder.id)).toBe(
    true,
  );
  expect(original.fixture.away.available?.relief.some(({ id }) => id === rightFielder.id)).toBe(
    false,
  );
  expect(altered.fixture.home.openingChanges).toContainEqual(
    expect.objectContaining({ reason: 'injury', position: 'P' }),
  );
  expect(altered.fixture.away.lineup[8].position).toBe('P');
  expect(altered.fixture.home.startingPitcher.id).toBe(rotation[0].id);
  const frozen = { ...altered, engine: 7 } as const;
  const opened = createPlayback(frozen);
  const restored = createPlayback(JSON.parse(JSON.stringify(frozen)));
  for (let cursor = 0; cursor < 30; cursor++) expect(restored.advance()).toEqual(opened.advance());
  expect(JSON.stringify(restored.snapshot())).toBe(JSON.stringify(opened.snapshot()));
  expect(restored.snapshot().away.openingChanges).toEqual(altered.fixture.away.openingChanges);
});

it.each([true, false])(
  'freezes healthy two-way reserves in both roles without duplicating the starting card (DH %s)',
  (dh) => {
    const bat = {
      ...away.bench[0],
      twoWay: {
        role: 'pitcher' as const,
        repertoire: away.rotation[0].repertoire,
        pitchingProfile: { whiff: -0.3, groundBallTendency: 0, command: -0.3 },
      },
    };
    const arm = {
      ...away.bullpen[0],
      twoWay: {
        role: 'batter' as const,
        position: 'DH' as const,
        bats: 'left' as const,
        battingProfile: { contact: 0.2, power: 0.2 },
        penaltyScale: 0.5,
      },
    };
    const roster = {
      ...away,
      bench: [bat, ...away.bench.slice(1)],
      bullpen: [arm, ...away.bullpen.slice(1)],
    };
    const input = leagueGameInputs({
      ...leagueGame,
      engine: 7,
      tuningProfile: 'standard-v8',
      rules: { ...leagueGame.rules, designatedHitter: dh },
      away: { ...leagueGame.away, roster },
    });
    const club = input.fixture.away;
    expect(club.available?.bench.map(({ id }) => id)).toEqual(
      expect.arrayContaining([bat.id, arm.id]),
    );
    expect(club.available?.relief.map(({ id }) => id)).toEqual(
      expect.arrayContaining([bat.id, arm.id]),
    );
    expect(club.available?.relief.find(({ id }) => id === bat.id)?.pitchingProfile).toEqual(
      bat.twoWay.pitchingProfile,
    );
    expect(club.available?.bench.find(({ id }) => id === arm.id)).toMatchObject({
      position: 'DH',
      battingProfile: arm.twoWay.battingProfile,
    });
    expect(new Set(club.lineup.map(({ id }) => id)).size).toBe(9);
    expect(
      club.available?.bench.some(
        ({ id }) =>
          club.lineup.some((player) => player.id === id) || club.startingPitcher.id === id,
      ),
    ).toBe(false);
    const frozen = { ...input, engine: 7 } as const;
    const first = createPlayback(frozen);
    const restored = createPlayback(JSON.parse(JSON.stringify(frozen)));
    for (let i = 0; i < 80; i++) expect(first.advance()).toEqual(restored.advance());
    const injured = leagueGameInputs({
      ...leagueGame,
      engine: 7,
      tuningProfile: 'standard-v8',
      away: {
        ...leagueGame.away,
        roster: {
          ...roster,
          injuredList: [
            { ...bat, gamesRemaining: 1 },
            { ...arm, gamesRemaining: 1 },
          ],
        },
      },
    });
    expect(JSON.stringify(injured.fixture.away.available)).not.toContain(bat.id);
    expect(JSON.stringify(injured.fixture.away.available)).not.toContain(arm.id);
  },
);

it('removes a two-way pitcher from relief when the opening manager selects him as a fielder', () => {
  const rightFielder = away.lineup.find(({ position }) => position === 'RF')!;
  const lineup = away.lineup.map((player) => ({
    ...player,
    bats: player.id === rightFielder.id ? ('right' as const) : ('switch' as const),
  }));
  const pitcher = {
    ...away.bullpen[0],
    twoWay: {
      role: 'batter' as const,
      position: 'RF' as const,
      bats: 'left' as const,
      battingProfile: { contact: 1, power: 1 },
      penaltyScale: 0.5,
    },
  };
  const opposing = home.rotation.map((player) => ({ ...player, throws: 'right' as const }));
  const input = leagueGameInputs({
    ...leagueGame,
    engine: 7,
    tuningProfile: 'standard-v8',
    lineupPolicy: standardLineupPolicy,
    rules: { ...leagueGame.rules, designatedHitter: true },
    away: {
      ...leagueGame.away,
      roster: { ...away, lineup, bullpen: [pitcher, ...away.bullpen.slice(1)] },
    },
    home: { ...leagueGame.home, roster: { ...home, rotation: opposing } },
  });
  expect(input.fixture.away.lineup.find(({ position }) => position === 'RF')?.id).toBe(pitcher.id);
  expect(input.fixture.away.available?.relief.some(({ id }) => id === pitcher.id)).toBe(false);
  expect(input.fixture.away.available?.bench.some(({ id }) => id === pitcher.id)).toBe(false);
});

it('freezes super utility eligibility only for enabled games before lineup decisions', () => {
  const bench = away.bench.map((player, index) =>
    index === 1 ? { ...player, quirks: [{ key: 'superUtility' as const, strength: 1 }] } : player,
  );
  const request = {
    ...leagueGame,
    engine: 7 as const,
    tuningProfile: 'standard-v9' as const,
    away: { ...leagueGame.away, roster: { ...away, bench } },
    rules: { ...leagueGame.rules, designatedHitter: true },
  };
  const active = leagueGameInputs({ ...request, utilityEnabled: true });
  const inactive = leagueGameInputs({ ...request, utilityEnabled: false });
  expect(
    active.fixture.away.available?.bench.find(({ id }) => id === bench[1].id)?.superUtilityActive,
  ).toBe(true);
  expect(
    inactive.fixture.away.available?.bench.find(({ id }) => id === bench[1].id)?.superUtilityActive,
  ).toBeUndefined();
  expect(bench[1].superUtilityActive).toBeUndefined();
});
