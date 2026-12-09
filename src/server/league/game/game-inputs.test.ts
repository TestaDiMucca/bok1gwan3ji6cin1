import { expect, it } from 'vitest';
import { standardLineupPolicy } from '#data/simulation/lineup-policy';
import { createPlayback } from '#server/games/playback';
import { generateLeague } from '#server/seeding/league';
import { simulateGame } from '#simulation/game';
import { leagueGameInputs } from './game-inputs.ts';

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

it('freezes both selected starters at ninth without changing the club lineup or DH games', () => {
  const { fixture } = leagueGameInputs(leagueGame);
  expect(fixture.park).toBe(home.park);
  for (const [side, roster, starter] of [
    ['away', away, away.rotation[2]],
    ['home', home, home.rotation[4]],
  ] as const) {
    const club = fixture[side];
    expect(club.startingPitcher.id).toBe(starter.id);
    expect(club.lineup).toHaveLength(9);
    expect(club.lineup.slice(0, 8)).toEqual(
      roster.lineup.filter(({ position }) => position !== 'DH'),
    );
    expect(club.lineup[8]).toMatchObject({ id: starter.id, position: 'P' });
    expect(roster.lineup.some(({ position }) => position === 'DH')).toBe(true);
  }

  const dh = leagueGameInputs({
    ...leagueGame,
    rules: { ...leagueGame.rules, designatedHitter: true },
  });
  expect(dh.fixture.away.lineup).toEqual(away.lineup);
  expect(dh.fixture.home.lineup).toEqual(home.lineup);
  const legacy = leagueGameInputs({ ...leagueGame, engine: 3, tuningProfile: 'standard-v3' });
  expect(legacy.fixture.away.lineup).toEqual(away.lineup);
  expect(legacy.fixture.home.lineup).toEqual(home.lineup);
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
