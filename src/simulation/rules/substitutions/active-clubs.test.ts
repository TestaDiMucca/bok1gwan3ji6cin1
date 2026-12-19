import { expect, it } from 'vitest';
import { standardV5 } from '#data/simulation/profiles/standard-v5';
import { standardV7 } from '#data/simulation/profiles/standard-v7';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { smallBallerTuning } from '#data/simulation/managers/personalities';
import { emergencyExhibitionFixture, exhibitionFixture } from '#fixtures/exhibition';
import { randomFor } from '#helpers/generation/selection';
import type {
  AvailablePitcher,
  ExhibitionFixture,
  ExhibitionTeam,
  LineupPlayer,
} from '#models/exhibition';
import type { GameInjury } from '#models/game-result';
import { createScorecard } from '#simulation/scoring/score-game';
import { fieldingBoxScore } from '#simulation/scoring/fielding-scorecard';
import { activeFielders, createActiveClubs } from './active-clubs.ts';
import { openingState, type GameState } from '#simulation/rules/game-flow';

const injury = (
  side: GameInjury['side'],
  playerId: string,
  role: GameInjury['role'],
): GameInjury => ({
  sequence: 8,
  batting: 'away',
  inning: 1,
  afterPlateAppearances: 2,
  side,
  playerId,
  role,
  gamesOut: 5,
});

function reserve(id: string, original: LineupPlayer, contact: number, speed: number): LineupPlayer {
  return { ...original, id, traits: { speed }, battingProfile: { contact } };
}

function continuousTeam(
  team: ExhibitionTeam,
  bench: readonly LineupPlayer[] = [],
  relief: readonly AvailablePitcher[] = [],
): ExhibitionTeam {
  return {
    ...team,
    available: { bench, relief },
    assignments: {
      battingOrder: [...team.lineup.map(({ id }) => id), ...bench.map(({ id }) => id)],
      fielders: {
        ...Object.fromEntries(
          team.lineup
            .filter(({ position }) => position !== 'P')
            .map(({ id, position }) => [position, id]),
        ),
        P: team.startingPitcher.id,
      },
      pitcherSlot: team.lineup.findIndex(({ position }) => position === 'P'),
      continuousOrder: true,
    },
  };
}

it('reduces voluntary pinch hits only in continuous orders', () => {
  const away = exhibitionFixture.away;
  const batter = reserve('weak-batter', away.lineup[0], -1, 0);
  const hitter = reserve('strong-reserve', batter, 1, 0);
  const team = {
    ...away,
    lineup: [batter, ...away.lineup.slice(1)],
    available: { bench: [hitter], relief: [] },
  };
  const state = {
    ...openingState,
    inning: 9,
    bases: [null, 'runner', null] as [null, string, null],
  };
  const attempt = (continuous: boolean, scale: number) => {
    const fixture = {
      ...exhibitionFixture,
      rules: { ...exhibitionFixture.rules, continuousBattingOrder: continuous },
      away: continuous ? { ...continuousTeam(team), available: team.available } : team,
    };
    const staff = {
      ...standardV16.staff,
      manager: { ...standardV16.staff.manager, pinchHitThreshold: 0 },
      substitutions: { ...standardV16.staff.substitutions!, continuousPinchHitScale: scale },
    };
    return createActiveClubs(fixture, staff, createScorecard(fixture, 5))
      .prepare(state, true)
      .changes.some(({ incomingId, position }) => incomingId === hitter.id && position === 'PH');
  };
  expect(attempt(true, 0)).toBe(false);
  expect(attempt(true, 1)).toBe(true);
  expect(attempt(false, 0)).toBe(true);
});

it('preserves worthwhile pinch hits and adds only positive-matchup Tinker chances on the same seeds', () => {
  const { away } = exhibitionFixture;
  const state = {
    ...openingState,
    inning: 8,
    bases: [null, away.lineup[1].id, null] as [null, string, null],
    nextBatter: { away: 0, home: 0 },
  };
  const matchupKey = 'manager/tinker-pinch-hit-v1/8/away/0/base-hitter/tinker-hitter';
  const extraSeed = Array.from({ length: 100 }, (_, seed) => seed).find((seed) => {
    const draw = randomFor(seed, matchupKey)();
    return draw >= 0.25 && draw < 0.5;
  })!;
  const baselineSeed = Array.from({ length: 100 }, (_, seed) => seed).find(
    (seed) => randomFor(seed, matchupKey)() > 0.6,
  )!;

  const attempt = (tinker: boolean, seed: number, marginal: boolean) => {
    const batter = {
      ...reserve('base-hitter', away.lineup[0], marginal ? 0.9 : -1, 0),
      bats: 'right' as const,
    };
    const candidate = {
      ...reserve('tinker-hitter', batter, marginal ? 1 : 1, 0),
      bats: 'left' as const,
    };
    const team = {
      ...away,
      lineup: [batter, ...away.lineup.slice(1)],
      managerQuirks: tinker ? [{ key: 'tinker' as const, strength: 1 }] : [],
      managerQuirkTuning: smallBallerTuning,
      available: { bench: [candidate], relief: [] },
    };
    const fixture = { ...exhibitionFixture, seed, away: team };
    const staff = {
      ...standardV7.staff,
      manager: {
        ...standardV7.staff.manager,
        pinchHitThreshold: marginal ? 1 : 0,
      },
    };
    const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
    return clubs.prepare(state, true).changes.map(({ incomingId }) => incomingId);
  };

  expect(attempt(false, baselineSeed, false)).toEqual(['tinker-hitter']);
  expect(attempt(true, baselineSeed, false)).toEqual(['tinker-hitter']);
  expect(attempt(false, extraSeed, true)).toEqual([]);
  expect(attempt(true, extraSeed, true)).toEqual(['tinker-hitter']);
});

it.each([standardV5.staff, standardV7.staff])(
  'uses legal pinch hitters and runners once and retains their slots (%#)',
  (staff) => {
    const away = exhibitionFixture.away;
    const [runner, hitter] = away.lineup;
    const runners = reserve('pinch-runner', runner, 0, 1);
    const better = reserve('pinch-hitter', hitter, 1, 0);
    const catcher = { ...better, id: 'backup-catcher', secondaryPositions: ['C'] as const };
    const offense = {
      ...away,
      lineup: [
        reserve(runner.id, runner, 0, -1),
        reserve(hitter.id, hitter, -1, 0),
        ...away.lineup.slice(2),
      ],
      available: { bench: [runners, catcher, better], relief: [] },
    } satisfies ExhibitionTeam;
    const fixture = { ...exhibitionFixture, away: offense };
    const score = createScorecard(fixture, 3);
    const clubs = createActiveClubs(fixture, staff, score);
    const state: GameState = {
      ...openingState,
      inning: 8,
      bases: [null, runner.id, null],
      nextBatter: { away: 1, home: 0 },
    };

    expect(clubs.prepare(state, false)).toEqual({ state, changes: [] });
    const changes = clubs.prepare(state, true);
    expect(changes.state.bases).toEqual([null, 'pinch-runner', null]);
    expect(changes.changes).toMatchObject([
      { slot: 0, incomingId: 'pinch-runner', position: 'PR' },
      { slot: 1, incomingId: 'pinch-hitter', position: 'PH' },
    ]);
    expect(clubs.prepare(changes.state, true).changes).toEqual([]);
    clubs.prepare({ ...openingState, inning: 8, batting: 'home' }, true);
    const active = clubs.fixture().away;
    expect(new Set(Object.values(activeFielders(active))).size).toBe(9);
    expect(active.lineup.slice(0, 2).map(({ id }) => id)).toEqual(['pinch-runner', 'pinch-hitter']);
    expect(score.boxScore().away.battingOrder?.filter(({ slot }) => slot < 2)).toMatchObject([
      { playerId: runner.id, slot: 0 },
      { playerId: 'pinch-runner', slot: 0 },
      { playerId: hitter.id, slot: 1 },
      { playerId: 'pinch-hitter', slot: 1 },
    ]);
  },
);

it('allows a pinch hitter who can catch to replace a fielder only when another viable spare catcher remains', () => {
  const { away } = exhibitionFixture;
  const hitter = { ...reserve(away.lineup[0].id, away.lineup[0], -0.6, 0), bats: 'right' as const };
  const catcher = {
    ...reserve('catcher-hitter', hitter, 0.5, 0),
    secondaryPositions: ['CF'] as const,
    position: 'C' as const,
  };
  const backup = { ...catcher, id: 'backup', secondaryPositions: [] };
  const state = { ...openingState, inning: 8, outs: 1 };
  for (const [bench, expected] of [
    [[catcher], []],
    [[catcher, backup], [catcher.id]],
  ] as const) {
    const fixture = {
      ...exhibitionFixture,
      away: {
        ...away,
        lineup: [hitter, ...away.lineup.slice(1)],
        available: { bench, relief: [] },
      },
    };
    const score = createScorecard(fixture, 3);
    const clubs = createActiveClubs(fixture, standardV7.staff, score);
    expect(clubs.prepare(state, true).changes.map(({ incomingId }) => incomingId)).toEqual(
      expected,
    );
    clubs.prepare({ ...openingState, inning: 8, batting: 'home' }, true);
    const lineup = clubs.fixture().away.lineup;
    expect(lineup[0].position).toBe('CF');
    expect(
      score.boxScore().away.battingOrder?.find(({ playerId }) => playerId === catcher.id)?.roles,
    ).toEqual(expected.length ? ['PH', 'CF'] : undefined);
  }
});

it('protects a sole emergency catcher path even when it uses multiple trained fielders', () => {
  const { away } = exhibitionFixture;
  const lineup = away.lineup.map((player): LineupPlayer => {
    if (player.position === '1B') return { ...player, secondaryPositions: ['C'] };
    if (player.position === '3B') return { ...player, secondaryPositions: ['1B'] };
    return player.position === 'LF' ? reserve(player.id, player, -1, 0) : player;
  });
  const slot = lineup.findIndex(({ position }) => position === 'LF');
  const outfielder = {
    ...reserve('reserve-fielder', lineup[slot], 1, 0),
    secondaryPositions: ['3B'] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    away: { ...away, lineup, available: { bench: [outfielder], relief: [] } },
  };
  const clubs = createActiveClubs(fixture, standardV7.staff, createScorecard(fixture, 3));
  const state = { ...openingState, inning: 8, nextBatter: { away: slot, home: 0 } };
  expect(clubs.prepare(state, true).changes).toEqual([]);
});

it('uses the incoming pitcher for the pinch-hit matchup after honoring the mid-inning minimum', () => {
  const { away, home } = exhibitionFixture;
  const hitter = reserve(away.lineup[0].id, away.lineup[0], -0.6, 0);
  const left = { ...reserve('left-hitter', hitter, 0.5, 0), bats: 'left' as const };
  const right = { ...left, id: 'right-hitter', bats: 'right' as const };
  const arm = {
    ...home.startingPitcher,
    id: 'new-pitcher',
    throws: 'left' as const,
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 94 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...away,
      lineup: [hitter, ...away.lineup.slice(1)],
      available: { bench: [left, right], relief: [] },
    },
    home: {
      ...home,
      startingPitcher: { ...home.startingPitcher, throws: 'right' as const },
      available: { bench: [], relief: [arm] },
    },
  };
  const staff = {
    ...standardV7.staff,
    manager: { ...standardV7.staff.manager, hookThreshold: 0, preservation: 0 },
  };
  const blocked = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
  for (let count = 0; count < 2; count++) blocked.settle('home', 0, true, false);
  const state = { ...openingState, inning: 8, outs: 1 };
  expect(blocked.prepare(state, true).changes.map(({ incomingId }) => incomingId)).toEqual([
    left.id,
  ]);
  const allowed = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
  for (let count = 0; count < 3; count++) allowed.settle('home', 0, true, false);
  expect(allowed.prepare(state, true).changes.map(({ incomingId }) => incomingId)).toEqual([
    arm.id,
    right.id,
  ]);
});

it('records a fielding replacement with no plate appearances and leaves the DH in place', () => {
  const home = exhibitionFixture.home;
  const slot = home.lineup.findIndex(({ position }) => position === 'CF');
  const current = home.lineup[slot];
  const weak = {
    ...current,
    fieldingProfile: { handling: -1, arm: -1 },
    traits: { speed: -1, reads: -1 },
  };
  const sub = {
    ...current,
    id: 'defensive-reserve',
    fieldingProfile: { handling: 1, arm: 1 },
    traits: { speed: 1, reads: 1 },
  };
  const fixture = {
    ...exhibitionFixture,
    home: {
      ...home,
      lineup: home.lineup.map((player, index) => (index === slot ? weak : player)),
      available: { bench: [sub], relief: [] },
    },
  };
  const score = createScorecard(fixture, 3);
  const clubs = createActiveClubs(fixture, standardV5.staff, score);
  const { changes } = clubs.prepare(
    { ...openingState, inning: 9, runs: { away: 0, home: 1 } },
    true,
  );
  expect(changes).toEqual([
    {
      team: 'home',
      outgoingId: current.id,
      incomingId: sub.id,
      position: 'CF',
      slot,
      reason: 'defense',
    },
  ]);
  expect(clubs.fixture().home.lineup.find(({ position }) => position === 'DH')).toEqual(
    home.lineup.find(({ position }) => position === 'DH'),
  );
  expect(score.boxScore().home.details?.batting[sub.id].plateAppearances).toBe(0);
});

it('reclassifies a continuous-order defender as a DH after a defensive replacement', () => {
  const { home } = exhibitionFixture;
  const slot = home.lineup.findIndex(({ position }) => position === 'CF');
  const current = home.lineup[slot];
  const weak = {
    ...current,
    fieldingProfile: { handling: -1, arm: -1 },
    traits: { speed: -1, reads: -1 },
  };
  const reserveFielder = {
    ...current,
    id: 'continuous-defensive-reserve',
    fieldingProfile: { handling: 1, arm: 1 },
    traits: { speed: 1, reads: 1 },
  };
  const team = continuousTeam(
    { ...home, lineup: home.lineup.map((player, index) => (index === slot ? weak : player)) },
    [reserveFielder],
  );
  const fixture = { ...exhibitionFixture, home: team };
  const score = createScorecard(fixture, 5);
  const fielding = fieldingBoxScore(
    true,
    { away: activeFielders(fixture.away), home: activeFielders(fixture.home) },
    {
      away: [],
      home: team.lineup.filter(({ position }) => position === 'DH').map(({ id }) => id),
    },
  );
  const clubs = createActiveClubs(fixture, standardV5.staff, score);
  clubs.prepare({ ...openingState, inning: 9, runs: { away: 0, home: 1 } }, true);

  expect(clubs.fixture().home.assignments?.fielders.CF).toBe(reserveFielder.id);
  expect(
    score.boxScore().home.battingOrder?.find(({ playerId }) => playerId === current.id)?.roles,
  ).toContain('DH');
  expect(fielding(score.boxScore()).home.fielding).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        playerId: current.id,
        position: 'DH',
        games: 1,
        starts: 0,
        outs: 0,
        putouts: 0,
        assists: 0,
        errors: 0,
      }),
    ]),
  );
});

it('replaces an injured runner in the batting slot and follows them onto the field', () => {
  const current = exhibitionFixture.away.lineup[0];
  const sub = { ...current, id: 'running-reserve' };
  const fixture = {
    ...exhibitionFixture,
    away: { ...exhibitionFixture.away, available: { bench: [sub], relief: [] } },
  };
  const score = createScorecard(fixture, 3);
  const clubs = createActiveClubs(fixture, standardV5.staff, score, true);
  const state: GameState = {
    ...openingState,
    bases: [current.id, null, null],
    nextBatter: { away: 1, home: 0 },
  };
  clubs.injure(injury('away', current.id, 'runner'));
  const { changes, state: replaced } = clubs.prepare(state, true);
  expect(replaced.bases).toEqual([sub.id, null, null]);
  expect(changes).toEqual([
    {
      team: 'away',
      outgoingId: current.id,
      incomingId: sub.id,
      slot: 0,
      position: 'PR',
      reason: 'injuredPositionPlayer',
    },
  ]);
  const nextHalf = { ...openingState, batting: 'home' } as const;
  expect(clubs.prepare(nextHalf, true).changes).toEqual([]);
  expect(activeFielders(clubs.fixture().away).CF).toBe(sub.id);
  expect(
    score.boxScore().away.battingOrder?.find(({ playerId }) => playerId === sub.id)?.roles,
  ).toEqual(['PR', 'CF']);
});

it('loses the DH to field nine when a fielder is injured and the reserves are exhausted', () => {
  const { home } = exhibitionFixture;
  const dh = home.lineup.find(({ position }) => position === 'DH')!;
  const slot = home.lineup.findIndex(({ position }) => position === 'C');
  const score = createScorecard(exhibitionFixture, 3);
  const clubs = createActiveClubs(exhibitionFixture, standardV5.staff, score, true);
  clubs.injure(injury('home', home.lineup[slot].id, 'fielder'));
  const { changes, forfeit } = clubs.prepare(openingState, true);
  const active = clubs.fixture().home;
  expect(forfeit).toBeUndefined();
  expect(active.lineup[slot]).toMatchObject({ id: home.startingPitcher.id, position: 'P' });
  expect(active.lineup.find(({ id }) => id === dh.id)?.position).toBe('C');
  expect(new Set(Object.values(activeFielders(active))).size).toBe(9);
  expect(changes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        reason: 'injuredPositionPlayer',
        incomingId: home.startingPitcher.id,
      }),
      expect.objectContaining({ reason: 'dhLost', outgoingId: dh.id, incomingId: dh.id }),
    ]),
  );
});

it('replaces an injured non-DH pitcher on base and lets the relief pitcher defend afterward', () => {
  const { away } = exhibitionFixture;
  const relief = {
    ...away.startingPitcher,
    id: 'reliever',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 93 }] as const,
  };
  const nonDh = {
    ...away,
    lineup: [
      ...away.lineup.filter(({ position }) => position !== 'DH'),
      { ...away.startingPitcher, position: 'P' as const },
    ],
    available: { bench: [], relief: [relief] },
  };
  const fixture = { ...exhibitionFixture, away: nonDh };
  const score = createScorecard(fixture, 3);
  const clubs = createActiveClubs(fixture, standardV5.staff, score, true);
  clubs.injure(injury('away', away.startingPitcher.id, 'batter'));
  const offense: GameState = { ...openingState, bases: [away.startingPitcher.id, null, null] };
  const replaced = clubs.prepare(offense, true);
  expect(replaced.state.bases).toEqual([relief.id, null, null]);
  expect(replaced.changes).toContainEqual(
    expect.objectContaining({
      incomingId: relief.id,
      slot: 8,
      position: 'PR',
      reason: 'injuredPitcher',
    }),
  );
  const defense = { ...openingState, batting: 'home' as const };
  expect(clubs.prepare(defense, true).changes).toContainEqual(
    expect.objectContaining({
      incomingId: relief.id,
      slot: 8,
      position: 'P',
      reason: 'reassignment',
    }),
  );
  expect(clubs.fixture().away.startingPitcher.id).toBe(relief.id);
});

it('keeps the ordinary DH available as an emergency pitcher when the bullpen is empty', () => {
  const { away } = exhibitionFixture;
  const dh = away.lineup.find(({ position }) => position === 'DH')!;
  const team = {
    ...away,
    lineup: away.lineup.map((player) => ({
      ...player,
      trainedPitcher: player.id !== dh.id,
    })),
    available: { bench: [], relief: [] },
  };
  const fixture = { ...exhibitionFixture, away: team };
  const clubs = createActiveClubs(fixture, standardV7.staff, createScorecard(fixture, 3), true);
  clubs.injure(injury('away', away.startingPitcher.id, 'pitcher'));

  const prepared = clubs.prepare({ ...openingState, batting: 'home' }, true);

  expect(prepared.forfeit).toBeUndefined();
  expect(clubs.pitcherId('away')).toBe(dh.id);
});

it('does not let a general DH emergency-pitch while covering a position player', () => {
  const home = exhibitionFixture.home;
  const dhSlot = home.lineup.findIndex(({ position }) => position === 'DH');
  const coveredSlot = home.lineup.findIndex(({ position }) => position === 'CF');
  const dh = {
    ...home.lineup[dhSlot],
    trainedPitcher: false,
    twoWay: {
      role: 'pitcher' as const,
      repertoire: [{ kind: 'fastball' as const, velocity: 93 }] as const,
      pitchingProfile: { command: 0.2, whiff: 0.2, delivery: 0.2, stamina: 0.2 },
    },
  };
  const lineup = home.lineup.map((player, slot) => ({
    ...player,
    trainedPitcher: slot !== coveredSlot && slot !== dhSlot,
    ...(slot === dhSlot ? { ...dh } : {}),
  }));
  const pitcherSlot = coveredSlot;
  const battingOrder = lineup.map(({ id }) => id);
  battingOrder[pitcherSlot] = home.startingPitcher.id;
  const reserve = {
    ...lineup[coveredSlot],
    id: 'dh-emergency-slot-reserve',
    trainedPitcher: false,
  };
  const team = {
    ...home,
    lineup,
    available: { bench: [reserve], relief: [] },
    assignments: {
      battingOrder,
      fielders: {
        ...Object.fromEntries(
          lineup
            .filter(({ position }) => position !== 'DH')
            .map(({ id, position }) => [position, id]),
        ),
        P: home.startingPitcher.id,
      },
      pitcherSlot,
      dh: {
        slot: dhSlot,
        coveredPosition: 'CF' as const,
        coveredPlayerId: lineup[coveredSlot].id,
      },
    },
  };
  const fixture = { ...exhibitionFixture, home: team };
  const clubs = createActiveClubs(fixture, standardV7.staff, createScorecard(fixture, 5), true);
  clubs.injure(injury('home', home.startingPitcher.id, 'pitcher'));

  const prepared = clubs.prepare({ ...openingState, batting: 'away' }, true);
  const active = clubs.fixture().home;

  expect(prepared.forfeit).toBeUndefined();
  expect(clubs.pitcherId('home')).toBe(reserve.id);
  expect(clubs.pitcherId('home')).not.toBe(dh.id);
  expect(active.assignments?.dh).toEqual(team.assignments.dh);
  expect(active.assignments?.battingOrder.filter((id) => id === dh.id)).toHaveLength(1);
});

it.each([true, false])(
  'keeps a general DH when an active fielder emergency-pitches (policy %s)',
  (policy) => {
    const home = exhibitionFixture.home;
    const dhSlot = home.lineup.findIndex(({ position }) => position === 'DH');
    const coveredSlot = home.lineup.findIndex(({ position }) => position === 'CF');
    const pitcherSlot = coveredSlot;
    const candidateSlot = home.lineup.findIndex(({ position }) => position === 'SS');
    const candidate = {
      ...home.lineup[candidateSlot],
      trainedPitcher: false,
      twoWay: {
        role: 'pitcher' as const,
        repertoire: [{ kind: 'fastball' as const, velocity: 93 }] as const,
        pitchingProfile: { command: 0.2, whiff: 0.2, delivery: 0.2, stamina: 0.2 },
      },
    };
    const lineup = home.lineup.map((player, slot) => ({
      ...player,
      trainedPitcher: slot !== candidateSlot && slot !== dhSlot,
      ...(slot === candidateSlot ? candidate : {}),
    }));
    const battingOrder = lineup.map(({ id }) => id);
    battingOrder[pitcherSlot] = home.startingPitcher.id;
    const covered = lineup[coveredSlot];
    const reserve = {
      ...lineup[dhSlot],
      id: 'dh-fielding-slot-reserve',
      trainedPitcher: true,
    };
    const dh = {
      slot: dhSlot,
      coveredPosition: 'CF' as const,
      coveredPlayerId: covered.id,
    };
    const team = {
      ...home,
      lineup,
      available: { bench: [covered, reserve], relief: [] },
      assignments: {
        battingOrder,
        fielders: {
          ...Object.fromEntries(
            lineup
              .filter(({ position }) => position !== 'DH')
              .map(({ id, position }) => [position, id]),
          ),
          P: home.startingPitcher.id,
        },
        pitcherSlot,
        dh,
      },
    };
    const fixture = { ...exhibitionFixture, home: team };
    const clubs = createActiveClubs(
      fixture,
      policy ? standardV7.staff : standardV5.staff,
      createScorecard(fixture, 5),
      true,
    );
    clubs.injure(injury('home', home.startingPitcher.id, 'pitcher'));

    const prepared = clubs.prepare({ ...openingState, batting: 'away' }, true);
    const active = clubs.fixture().home;

    expect(prepared.forfeit).toBeUndefined();
    expect(clubs.pitcherId('home')).toBe(candidate.id);
    expect(active.assignments?.dh).toEqual(dh);
    expect(active.assignments?.battingOrder[pitcherSlot]).toBe(reserve.id);
    expect(active.assignments?.battingOrder[candidateSlot]).toBe(candidate.id);
    expect(active.lineup[pitcherSlot]).toMatchObject({
      id: reserve.id,
      position: 'SS',
      unfamiliarPosition: true,
    });
    expect(active.assignments?.fielders).toMatchObject({
      P: candidate.id,
      SS: reserve.id,
      CF: covered.id,
    });
    expect(new Set(Object.values(active.assignments!.fielders)).size).toBe(9);
  },
);

it.each([
  { recentPitches: 0, eligible: true },
  { recentPitches: 1_000, eligible: false },
])(
  'lets an active replacement DH cover P only within workload (recent pitches: $recentPitches)',
  ({ recentPitches, eligible }) => {
    const { home } = exhibitionFixture;
    const dh = home.lineup.find(({ position }) => position === 'DH')!;
    const twoWay = {
      ...reserve('replacement-pitcher-dh', dh, 1, 1),
      position: 'DH' as const,
      twoWay: {
        role: 'pitcher' as const,
        repertoire: [{ kind: 'fastball' as const, velocity: 93 }] as const,
        pitchingProfile: { command: 0.2, whiff: 0.2, delivery: 0.2, stamina: 0.2 },
      },
    };
    const arm: AvailablePitcher = {
      ...twoWay,
      throws: 'right',
      workloadRole: 'long',
      recentPitches,
      repertoire: twoWay.twoWay.repertoire,
      pitchingProfile: twoWay.twoWay.pitchingProfile,
    };
    const dhSlot = home.lineup.findIndex(({ id }) => id === dh.id);
    const team = {
      ...home,
      available: { bench: [twoWay], relief: [arm] },
      assignments: {
        battingOrder: home.lineup.map(({ id }) => id),
        fielders: {
          ...Object.fromEntries(
            home.lineup
              .filter(({ position }) => position !== 'DH' && position !== 'P')
              .map(({ id, position }) => [position, id]),
          ),
          P: home.startingPitcher.id,
        },
        dh: {
          slot: dhSlot,
          coveredPosition: 'P' as const,
          coveredPlayerId: home.startingPitcher.id,
        },
      },
    };
    const fixture = { ...exhibitionFixture, home: team };
    const clubs = createActiveClubs(fixture, standardV7.staff, createScorecard(fixture, 5));
    clubs.injure(injury('home', dh.id, 'batter'));
    clubs.injure(injury('home', home.startingPitcher.id, 'pitcher'));

    const prepared = clubs.prepare({ ...openingState, batting: 'away' }, true);
    const active = clubs.fixture().home;

    expect(active.lineup[dhSlot].id).toBe(twoWay.id);
    expect(clubs.pitcherId('home') === twoWay.id).toBe(eligible);
    if (eligible)
      expect(prepared.changes).toContainEqual(expect.objectContaining({ incomingId: twoWay.id }));
  },
);

it('keeps the replacement fielder assigned after a relief-pitcher pinch-hit double switch', () => {
  const { away } = exhibitionFixture;
  const positionSlot = 5;
  const positionPlayer = away.lineup.filter(({ position }) => position !== 'DH')[positionSlot];
  const pitcher = {
    ...away.startingPitcher,
    battingProfile: { contact: -1, power: -1 },
    position: 'P' as const,
  };
  const hitter = {
    ...positionPlayer,
    id: 'relief-pinch-hitter',
    traits: { strength: 1, speed: 1, reads: 1 },
    battingProfile: { contact: 1, power: 1 },
  };
  const relief: AvailablePitcher = {
    ...away.startingPitcher,
    id: 'relief-pinch-arm',
    battingProfile: { contact: -1, power: -1 },
    workloadRole: 'short',
    recentPitches: 0,
    repertoire: [{ kind: 'fastball', velocity: 93 }],
  };
  const backup: AvailablePitcher = {
    ...relief,
    id: 'relief-pinch-backup',
    pitchingProfile: { command: -1, whiff: -1, delivery: -1, stamina: -1 },
  };
  const team = {
    ...away,
    managerAbsent: false,
    lineup: [...away.lineup.filter(({ position }) => position !== 'DH'), pitcher],
    available: { bench: [hitter], relief: [relief, backup] },
  };
  const fixture = {
    ...exhibitionFixture,
    away: team,
    rules: { ...exhibitionFixture.rules, designatedHitter: false },
  };
  const staff = {
    ...standardV16.staff,
    substitutions: {
      ...standardV16.staff.substitutions,
      nonDh: {
        ...standardV16.staff.substitutions?.nonDh,
        reliefPinchHitPreference: true,
        reliefPinchHitAdaptability: true,
      },
    },
  };
  const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 5));
  clubs.injure(injury('away', pitcher.id, 'pitcher'));
  const firstChange = clubs.prepare({ ...openingState, inning: 8, batting: 'home' }, true);
  expect(firstChange.changes).toContainEqual(
    expect.objectContaining({ incomingId: relief.id, reason: 'injuredPitcher' }),
  );
  expect(clubs.pitcherId('away')).toBe(relief.id);
  expect(clubs.managerPresent('away')).toBe(true);
  clubs.settle('away', 0, true, true);

  const pinchHit = clubs.prepare(
    {
      ...openingState,
      inning: 8,
      batting: 'away',
      nextBatter: { away: team.lineup.findIndex(({ position }) => position === 'P'), home: 0 },
    },
    true,
  );
  expect(pinchHit.changes).toContainEqual(
    expect.objectContaining({ incomingId: hitter.id, reason: 'pinchHit' }),
  );

  const doubleSwitch = clubs.prepare({ ...openingState, inning: 8, batting: 'home' }, true);
  const active = clubs.fixture().away;
  const fielders = activeFielders(active);
  const hitterPosition = active.lineup.find(({ id }) => id === hitter.id)?.position;

  expect(doubleSwitch.changes).toContainEqual(
    expect.objectContaining({ incomingId: hitter.id, reason: 'doubleSwitch' }),
  );
  expect(hitterPosition).toBe(positionPlayer.position);
  expect(fielders[hitterPosition as keyof typeof fielders]).toBe(hitter.id);
  expect(Object.keys(fielders)).toHaveLength(9);
});

it.each(['workload', 'injury'] as const)(
  'keeps an in-order two-way reliever in their batting slot after a %s pitching change',
  (cause) => {
    const { home } = emergencyExhibitionFixture;
    const batter = reserve('two-way-reliever', home.lineup[0], 0.8, 0);
    const arm = {
      ...home.startingPitcher,
      id: batter.id,
      workloadRole: 'long' as const,
      repertoire: [{ kind: 'fastball' as const, velocity: 90 }] as const,
    };
    const fixture = {
      ...emergencyExhibitionFixture,
      home: continuousTeam(home, [batter], [arm]),
    };
    const staff = {
      ...standardV7.staff,
      manager: { ...standardV7.staff.manager, hookThreshold: 0, preservation: 0 },
    };
    const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 5), true);
    const state = { ...openingState, batting: 'away' as const };

    if (cause === 'injury') clubs.injure(injury('home', home.startingPitcher.id, 'pitcher'));
    const first = clubs.prepare(state, true);
    if (cause === 'workload') {
      for (let count = 0; count < 3; count++) clubs.settle('home', 0, true, false);
    }
    const changed = cause === 'injury' ? first : clubs.prepare(state, true);
    const active = clubs.fixture().home;
    const order = active.assignments!.battingOrder;

    expect(changed.changes).toContainEqual(
      expect.objectContaining({
        incomingId: batter.id,
        position: 'P',
        reason: cause === 'injury' ? 'injuredPitcher' : 'workload',
      }),
    );
    expect(active.startingPitcher.id).toBe(batter.id);
    expect(active.assignments?.pitcherSlot).toBe(order.indexOf(batter.id));
    expect(order[home.lineup.findIndex(({ position }) => position === 'P')]).toBeNull();
    expect(order.filter((id) => id === batter.id)).toHaveLength(1);
  },
);

it('leaves an injured continuous-order batter slot vacant when an in-order defender replaces them', () => {
  const { away } = emergencyExhibitionFixture;
  const injured = away.lineup.find(({ position }) => position === 'CF')!;
  const reserveFielder = reserve('in-order-cf', injured, 0.7, 0);
  const fixture = {
    ...emergencyExhibitionFixture,
    away: continuousTeam(away, [reserveFielder]),
  };
  const score = createScorecard(fixture, 5);
  const clubs = createActiveClubs(fixture, standardV7.staff, score, true);
  const state: GameState = {
    ...openingState,
    bases: [injured.id, null, null],
  };

  clubs.injure(injury('away', injured.id, 'runner'));
  const prepared = clubs.prepare(state, true);
  const active = clubs.fixture().away;
  const slot = away.lineup.findIndex(({ id }) => id === injured.id);

  expect(prepared.state.bases).toEqual([null, null, null]);
  expect(prepared.changes).toContainEqual(
    expect.objectContaining({ incomingId: reserveFielder.id, position: 'CF' }),
  );
  expect(active.assignments?.battingOrder[slot]).toBeNull();
  expect(active.assignments?.battingOrder.at(-1)).toBe(reserveFielder.id);
  expect(active.assignments?.fielders.CF).toBe(reserveFielder.id);
  expect(clubs.takeRunnerRemovals()).toEqual([{ team: 'away', runnerId: injured.id }]);
});

it('records an outside-order reserve as a continuous-order pinch runner', () => {
  const { away } = emergencyExhibitionFixture;
  const injured = reserve('injured-bench-slot', away.lineup[0], 0.6, 0.3);
  const relief: AvailablePitcher = {
    ...away.startingPitcher,
    id: 'outside-order-relief',
    workloadRole: 'long',
    recentPitches: 0,
    repertoire: [{ kind: 'fastball', velocity: 90 }],
  };
  const fixture = {
    ...emergencyExhibitionFixture,
    away: continuousTeam(away, [injured], [relief]),
  };
  const score = createScorecard(fixture, 5);
  const clubs = createActiveClubs(fixture, standardV7.staff, score, true);
  clubs.injure(injury('away', injured.id, 'runner'));
  const prepared = clubs.prepare({ ...openingState, bases: [injured.id, null, null] }, true);

  expect(prepared.state.bases).toEqual([relief.id, null, null]);
  expect(clubs.fixture().away.assignments?.battingOrder.at(-1)).toBe(relief.id);
  expect(
    score.boxScore().away.battingOrder?.find(({ playerId }) => playerId === relief.id)?.roles,
  ).toContain('PR');
});

it('does not move a fixed-slot bench batter into another player’s slot as a pinch runner', () => {
  const { away } = emergencyExhibitionFixture;
  const runner = away.lineup[0];
  const reserveRunner = reserve('fixed-slot-runner', runner, 0.7, 1);
  const fixture = {
    ...emergencyExhibitionFixture,
    away: continuousTeam(away, [reserveRunner]),
  };
  const clubs = createActiveClubs(fixture, standardV7.staff, createScorecard(fixture, 5), true);
  const state: GameState = {
    ...openingState,
    inning: 8,
    bases: [null, runner.id, null],
    runs: { away: 0, home: 1 },
  };

  const prepared = clubs.prepare(state, true);

  expect(prepared.changes).toEqual([]);
  expect(prepared.state.bases).toEqual(state.bases);
  expect(
    clubs.fixture().away.assignments?.battingOrder.filter((id) => id === reserveRunner.id),
  ).toHaveLength(1);
});

it('suppresses optional bench substitutions for a team without a manager', () => {
  const away = exhibitionFixture.away;
  const [runner, hitter] = away.lineup;
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...away,
      managerAbsent: true,
      lineup: [
        reserve(runner.id, runner, 0, -1),
        reserve(hitter.id, hitter, -1, 0),
        ...away.lineup.slice(2),
      ],
      available: {
        bench: [reserve('fast', runner, 0, 1), reserve('strong', hitter, 1, 0)],
        relief: [],
      },
    },
  };
  const clubs = createActiveClubs(fixture, standardV7.staff, createScorecard(fixture, 3));
  const state = {
    ...openingState,
    inning: 8,
    bases: [null, runner.id, null] as const,
    nextBatter: { away: 1, home: 0 },
  };
  expect(clubs.prepare(state, true).changes).toEqual([]);
});

it('disables optional tactics after a manager ejection but keeps mandatory pitcher replacement', () => {
  const { away } = exhibitionFixture;
  const [runner, hitter] = away.lineup;
  const arm = {
    ...away.startingPitcher,
    id: 'mandatory-reliever',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball' as const, velocity: 94 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...away,
      lineup: [
        reserve(runner.id, runner, 0, -1),
        reserve(hitter.id, hitter, -1, 0),
        ...away.lineup.slice(2),
      ],
      managerQuirks: [{ key: 'tinker' as const, strength: 1 }],
      managerQuirkTuning: smallBallerTuning,
      available: {
        bench: [reserve('better-hitter', hitter, 1, 0)],
        relief: [arm],
      },
    },
  };
  const clubs = createActiveClubs(fixture, standardV7.staff, createScorecard(fixture, 3));
  expect(clubs.ejectManager('away')).toBe(true);
  const offense: GameState = {
    ...openingState,
    inning: 8,
    bases: [null, runner.id, null],
    nextBatter: { away: 1, home: 0 },
  };
  expect(clubs.prepare(offense, true).changes).toEqual([]);
  clubs.injure(injury('away', away.startingPitcher.id, 'pitcher'));
  expect(
    clubs.prepare({ ...openingState, inning: 8, batting: 'home' }, true).changes,
  ).toContainEqual(
    expect.objectContaining({
      incomingId: arm.id,
      reason: 'injuredPitcher',
    }),
  );
  expect(clubs.fixture().away.managerAbsent).toBe(true);
});

it('holds a managerless pitcher during an inning but permits a change at the next half inning', () => {
  const home = exhibitionFixture.home;
  const arm = {
    ...home.startingPitcher,
    id: 'reliever-test',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 94 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    home: { ...home, managerAbsent: true, available: { bench: [], relief: [arm] } },
  };
  const staff = {
    ...standardV7.staff,
    manager: { ...standardV7.staff.manager, hookThreshold: 0, preservation: 0 },
  };
  const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
  clubs.prepare(openingState, true);
  for (let i = 0; i < 3; i++) clubs.settle('home', 0, true, false);
  expect(clubs.prepare({ ...openingState, outs: 1 }, true).changes).toEqual([]);
  clubs.settle('home', 0, true, true);
  clubs.prepare({ ...openingState, batting: 'home' }, true);
  expect(clubs.prepare({ ...openingState, inning: 2 }, true).changes).toMatchObject([
    { incomingId: arm.id, position: 'P' },
  ]);
});

it('follows a legal opener and later planned relief sequence without using protected or absent arms', async () => {
  const { neutralManagerTraits } = await import('#models/league/manager');
  const { managerStrategyTuning } = await import('#data/simulation/managers/strategy');
  const { standardV8 } = await import('#data/simulation/profiles/standard-v8');
  const { strategyPolicy } = await import('#simulation/decisions/managers/strategy/policy');
  const home = exhibitionFixture.home;
  const arm = (id: string) => ({
    ...home.startingPitcher,
    id,
    name: id,
    workloadRole: 'long' as const,
    repertoire: [{ kind: 'fastball' as const, velocity: 90 }] as const,
  });
  const bulk = arm('bulk'),
    finish = arm('finish'),
    guarded = { ...arm('future-starter'), rotationProtected: true };
  const strategy = {
    managerId: 'test',
    managerRevision: 0,
    traits: neutralManagerTraits,
    policy: strategyPolicy(standardV8.lineup, managerStrategyTuning),
    plan: {
      version: 1 as const,
      baseline: 'test',
      managerId: 'test',
      managerRevision: 0,
      completedGames: 0,
      lineup: [],
      rotation: [],
      nextDue: [],
      changedAt: {},
    },
    pitchingPlan: {
      version: 1 as const,
      kind: 'opener' as const,
      reason: 'rest' as const,
      dueId: 'resting',
      starterId: home.startingPitcher.id,
      openerBudget: 1,
      reliefOrder: ['absent', guarded.id, bulk.id, finish.id],
      rotationParticipants: [],
    },
  };
  const fixture = {
    ...exhibitionFixture,
    home: {
      ...home,
      managerStrategy: strategy,
      available: { bench: [], relief: [guarded, finish, bulk] },
    },
  };
  const staff = {
    ...standardV7.staff,
    manager: { ...standardV7.staff.manager, hookThreshold: 0, preservation: 0 },
  };
  const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
  expect(clubs.prepare(openingState, true).changes).toEqual([]);
  for (let i = 0; i < 3; i++) clubs.settle('home', 0, true, false);
  expect(clubs.prepare(openingState, true).changes).toContainEqual(
    expect.objectContaining({ incomingId: bulk.id, reason: 'workload' }),
  );
  for (let i = 0; i < 3; i++) clubs.settle('home', 0, true, false);
  expect(clubs.prepare(openingState, true).changes).toContainEqual(
    expect.objectContaining({ incomingId: finish.id, reason: 'workload' }),
  );
});

it('protects an active starter bid from planned relief unless the manager is Team-first', async () => {
  const { neutralManagerTraits } = await import('#models/league/manager');
  const { managerStrategyTuning } = await import('#data/simulation/managers/strategy');
  const { standardV8 } = await import('#data/simulation/profiles/standard-v8');
  const { strategyPolicy } = await import('#simulation/decisions/managers/strategy/policy');
  const { home } = exhibitionFixture;
  const arm = {
    ...home.startingPitcher,
    id: 'planned-reliever',
    workloadRole: 'long' as const,
    repertoire: [{ kind: 'fastball' as const, velocity: 90 }] as const,
  };
  const strategy = {
    managerId: 'test',
    managerRevision: 0,
    traits: neutralManagerTraits,
    policy: strategyPolicy(standardV8.lineup, managerStrategyTuning),
    plan: {
      version: 1 as const,
      baseline: 'test',
      managerId: 'test',
      managerRevision: 0,
      completedGames: 0,
      lineup: [],
      rotation: [],
      nextDue: [],
      changedAt: {},
    },
    pitchingPlan: {
      version: 1 as const,
      kind: 'opener' as const,
      reason: 'rest' as const,
      dueId: 'resting',
      starterId: home.startingPitcher.id,
      openerBudget: 1,
      reliefOrder: [arm.id],
      rotationParticipants: [],
    },
  };
  for (const [managerQuirks, expected] of [
    [[], []],
    [[{ key: 'teamFirst' as const, strength: 1 }], [arm.id]],
  ] as const) {
    const fixture = {
      ...exhibitionFixture,
      home: {
        ...home,
        managerQuirks,
        managerQuirkTuning: smallBallerTuning,
        managerStrategy: strategy,
        available: { bench: [], relief: [arm] },
      },
    };
    const clubs = createActiveClubs(fixture, standardV7.staff, createScorecard(fixture, 3));
    const state = { ...openingState, inning: 8, batting: 'away' as const };
    clubs.prepare(state, true);
    for (let count = 0; count < 3; count++) clubs.settle('home', 0, true, false);
    expect(clubs.prepare(state, true).changes.map(({ incomingId }) => incomingId)).toEqual(
      expected,
    );
  }
});

it('limits V16 safety hooks to a protected starter bid and keeps the three-batter rule', () => {
  const { home } = exhibitionFixture;
  const arm = (id: string) => ({
    ...home.startingPitcher,
    id,
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball' as const, velocity: 94 }] as const,
  });
  const firstReliever = arm('safety-reliever');
  const secondReliever = arm('second-safety-reliever');
  const fixture: ExhibitionFixture = {
    ...exhibitionFixture,
    home: {
      ...home,
      managerQuirks: [],
      managerQuirkTuning: standardV16.managerQuirkTuning,
      available: { bench: [], relief: [firstReliever, secondReliever] },
    },
  };
  const state = { ...openingState, inning: 9, batting: 'away' as const };
  const staff = {
    ...standardV16.staff,
    manager: { ...standardV16.staff.manager, hookThreshold: 100 },
  };
  const overwork = (team: ExhibitionTeam, inning = 9) => {
    const currentFixture = { ...fixture, home: team };
    const clubs = createActiveClubs(currentFixture, staff, createScorecard(currentFixture, 3));
    const currentState = { ...state, inning };
    for (let count = 0; count < 200; count++) clubs.settle('home', 0, false, false);
    expect(clubs.prepare(currentState, true).changes).toEqual([]);
    for (let count = 0; count < 3; count++) clubs.settle('home', 0, true, false, 'strikeout');
    return clubs.prepare(currentState, true).changes;
  };
  const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
  for (let count = 0; count < 200; count++) clubs.settle('home', 0, false, false);
  expect(clubs.prepare(state, true).changes).toEqual([]);
  for (let count = 0; count < 3; count++) clubs.settle('home', 0, true, false, 'strikeout');
  const firstReliefChange = clubs.prepare(state, true).changes[0];
  expect(firstReliefChange?.reason).toBe('workload');
  expect([firstReliever.id, secondReliever.id]).toContain(firstReliefChange?.incomingId);
  for (let count = 0; count < 200; count++) clubs.settle('home', 0, false, false);
  clubs.prepare(state, true);
  for (let count = 0; count < 3; count++) clubs.settle('home', 0, true, false, 'strikeout');
  expect(clubs.prepare(state, true).changes).toEqual([]);

  expect(overwork({ ...fixture.home, managerQuirks: [{ key: 'teamFirst', strength: 1 }] })).toEqual(
    [],
  );
  expect(overwork({ ...fixture.home, managerAbsent: true })).toEqual([]);
  expect(overwork({ ...fixture.home, managerQuirkTuning: undefined })).toEqual([]);
  expect(overwork(fixture.home, 7)).toEqual([]);
});
