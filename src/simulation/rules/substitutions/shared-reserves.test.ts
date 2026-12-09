import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import type { AvailablePitcher, ExhibitionFixture, LineupPlayer } from '#models/exhibition';
import { openingState } from '#simulation/rules/game-flow';
import { createScorecard } from '#simulation/scoring/score-game';
import { createActiveClubs } from './active-clubs.ts';
import { createSharedReserveClaims } from './shared-reserves.ts';

const candidate: LineupPlayer = {
  ...exhibitionFixture.away.lineup[0],
  id: 'shared',
  battingProfile: { contact: 1, power: 1 },
  traits: { speed: 1 },
  secondaryPositions: ['1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'],
};
const arm: AvailablePitcher = {
  ...exhibitionFixture.home.startingPitcher,
  id: candidate.id,
  repertoire: [{ kind: 'fastball', velocity: 94 }],
  workloadRole: 'short',
};
const fixture: ExhibitionFixture = {
  ...exhibitionFixture,
  rules: { ...exhibitionFixture.rules, sharedReserves: true },
  away: { ...exhibitionFixture.away, available: { bench: [candidate], relief: [arm] } },
  home: { ...exhibitionFixture.home, available: { bench: [candidate], relief: [arm] } },
};

it('claims a group atomically, keeps starters owned, and leaves speculative checks unclaimed', () => {
  expect(createSharedReserveClaims(exhibitionFixture)).toBeUndefined();
  const claims = createSharedReserveClaims(fixture)!;
  const away = claims.forSide('away');
  const home = claims.forSide('home');
  expect(away.eligible(candidate.id)).toBe(true);
  expect(home.eligible(candidate.id)).toBe(true);
  expect(claims.owner(candidate.id)).toBeUndefined();
  expect(() => away.commit([candidate.id, fixture.home.lineup[0].id])).toThrow('unavailable');
  expect(claims.owner(candidate.id)).toBeUndefined();
  away.commit([candidate.id, candidate.id]);
  expect(home.eligible(candidate.id)).toBe(false);
  expect(() => home.commit([candidate.id])).toThrow('unavailable');
  expect(() => away.commit(['not-frozen'])).toThrow('unavailable');
});

it('claims actual pinch-runner and pinch-hitter entries before the other side can select them', () => {
  const staff = {
    ...standardV8.staff,
    substitutions: undefined,
    manager: {
      ...standardV8.staff.manager,
      pinchRunThreshold: -10,
      pinchHitThreshold: -10,
      defenseThreshold: 10,
    },
  };
  const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 3), true);
  const runner = fixture.away.lineup[0];
  const away = {
    ...openingState,
    inning: 8,
    bases: [null, runner.id, null] as const,
    runs: { away: 0, home: 1 },
  };
  const first = clubs.prepare({ ...away, bases: [...away.bases] }, true);
  expect(first.changes).toContainEqual(
    expect.objectContaining({ incomingId: candidate.id, position: 'PR', team: 'away' }),
  );
  const second = clubs.prepare(
    { ...openingState, inning: 8, batting: 'home', runs: { away: 1, home: 0 } },
    true,
  );
  expect(second.changes.some((change) => change.incomingId === candidate.id)).toBe(false);
  expect(clubs.fixture().home.lineup.some((player) => player.id === candidate.id)).toBe(false);
});

it('claims relief before any later opposing pinch hit and recreates ownership on replay', () => {
  const staff = {
    ...standardV8.staff,
    substitutions: undefined,
    manager: {
      ...standardV8.staff.manager,
      hookThreshold: 0,
      preservation: 0,
      pinchHitThreshold: -10,
    },
  };
  const run = () => {
    const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 3), true);
    for (let i = 0; i < 4; i++) clubs.settle('home', 0, true, false);
    const first = clubs.prepare({ ...openingState, inning: 8 }, true);
    expect(first.changes).toContainEqual(
      expect.objectContaining({ incomingId: arm.id, team: 'home', position: 'P' }),
    );
    const second = clubs.prepare({ ...openingState, inning: 8, runs: { away: 0, home: 1 } }, true);
    expect(
      second.changes.some((change) => change.team === 'away' && change.incomingId === candidate.id),
    ).toBe(false);
    return { first, second, fixture: clubs.fixture() };
  };
  expect(run()).toEqual(run());
});

function nonDhShared(reserve: LineupPlayer, pitcher: AvailablePitcher): ExhibitionFixture {
  const team = (side: 'away' | 'home') => ({
    ...fixture[side],
    lineup: [
      ...fixture[side].lineup.filter((player) => player.position !== 'DH'),
      { ...fixture[side].startingPitcher, position: 'P' as const },
    ],
    available: { bench: [reserve], relief: [pitcher] },
  });
  return {
    ...fixture,
    rules: { ...fixture.rules, designatedHitter: false },
    away: team('away'),
    home: team('home'),
  };
}

it.each(['PH', 'PR'] as const)(
  'claims an injured pitcher replacement at %s entry and permits only its same-side pending mound change',
  (role) => {
    const game = nonDhShared(candidate, arm);
    const clubs = createActiveClubs(game, standardV8.staff, createScorecard(game, 3), true);
    const pitcherId = game.home.startingPitcher.id;
    clubs.injure({
      side: 'home',
      playerId: pitcherId,
      role: 'pitcher',
      inning: 2,
      sequence: 1,
      batting: 'home',
      afterPlateAppearances: 0,
      gamesOut: 1,
    });
    const first = clubs.prepare(
      {
        ...openingState,
        inning: 2,
        batting: 'home',
        bases: role === 'PR' ? [pitcherId, null, null] : [null, null, null],
      },
      true,
    );
    expect(first.changes).toContainEqual(
      expect.objectContaining({ team: 'home', incomingId: arm.id, position: role }),
    );
    const next = clubs.prepare({ ...openingState, inning: 2 }, true);
    expect(next.forfeit).toBeUndefined();
    expect(clubs.fixture().home.startingPitcher.id).toBe(arm.id);
    expect(clubs.fixture().away.lineup.some((player) => player.id === arm.id)).toBe(false);
  },
);

it('claims both incoming people in a double switch and excludes both from the opposing pool', () => {
  const reserve = { ...candidate, id: 'switch-fielder', position: 'LF' as const };
  const game = nonDhShared(reserve, { ...arm, workloadRole: 'long' });
  const staff = {
    ...standardV8.staff,
    manager: { ...standardV8.staff.manager, hookThreshold: 0, preservation: 0 },
  };
  const clubs = createActiveClubs(game, staff, createScorecard(game, 3), true);
  for (let i = 0; i < 3; i++) clubs.settle('home', 0, true, false);
  const changed = clubs.prepare(
    { ...openingState, inning: 7, nextBatter: { away: 0, home: 8 } },
    true,
  );
  expect(
    changed.changes
      .filter((change) => change.reason === 'doubleSwitch')
      .map((change) => change.incomingId)
      .sort(),
  ).toEqual([arm.id, reserve.id].sort());
  clubs.injure({
    side: 'away',
    playerId: game.away.startingPitcher.id,
    role: 'pitcher',
    inning: 7,
    sequence: 2,
    batting: 'away',
    afterPlateAppearances: 0,
    gamesOut: 1,
  });
  const reply = clubs.prepare({ ...openingState, inning: 7 }, true);
  expect(
    reply.changes.some(
      (change) => change.team === 'away' && [arm.id, reserve.id].includes(change.incomingId),
    ),
  ).toBe(false);
});

it('claims emergency alignment and forced positional replacements without allowing cross-side reuse', () => {
  const game = nonDhShared(candidate, arm);
  const noRelief = {
    ...game,
    home: { ...game.home, available: { bench: [candidate], relief: [] } },
    away: { ...game.away, available: { bench: [candidate], relief: [] } },
  };
  const clubs = createActiveClubs(noRelief, standardV8.staff, createScorecard(noRelief, 3), true);
  const fielder = noRelief.home.lineup.find((player) => player.position === 'CF')!;
  clubs.injure({
    side: 'home',
    playerId: fielder.id,
    role: 'fielder',
    inning: 8,
    sequence: 1,
    batting: 'away',
    afterPlateAppearances: 0,
    gamesOut: 1,
  });
  const changed = clubs.prepare({ ...openingState, inning: 8 }, true);
  expect(changed.changes).toContainEqual(
    expect.objectContaining({
      team: 'home',
      incomingId: candidate.id,
      reason: 'injuredPositionPlayer',
    }),
  );
  clubs.injure({
    side: 'away',
    playerId: noRelief.away.lineup[0].id,
    role: 'fielder',
    inning: 8,
    sequence: 2,
    batting: 'home',
    afterPlateAppearances: 0,
    gamesOut: 1,
  });
  const reply = clubs.prepare({ ...openingState, inning: 8, batting: 'home' }, true);
  expect(
    reply.changes.some((change) => change.team === 'away' && change.incomingId === candidate.id),
  ).toBe(false);
});

it('claims an emergency reserve arm at the actual forced mound change', () => {
  const game = nonDhShared(candidate, arm);
  const noRelief = {
    ...game,
    home: { ...game.home, available: { bench: [candidate], relief: [] } },
    away: { ...game.away, available: { bench: [candidate], relief: [] } },
  };
  const clubs = createActiveClubs(noRelief, standardV8.staff, createScorecard(noRelief, 3), true);
  clubs.injure({
    side: 'home',
    playerId: noRelief.home.startingPitcher.id,
    role: 'pitcher',
    inning: 2,
    sequence: 1,
    batting: 'away',
    afterPlateAppearances: 0,
    gamesOut: 1,
  });
  const changed = clubs.prepare({ ...openingState, inning: 2 }, true);
  expect(changed.forfeit).toBeUndefined();
  expect(clubs.fixture().home.startingPitcher.id).toBe(candidate.id);
  expect(changed.changes).toContainEqual(
    expect.objectContaining({
      team: 'home',
      incomingId: candidate.id,
      position: 'P',
      reason: 'injuredPitcher',
    }),
  );
  clubs.injure({
    side: 'away',
    playerId: noRelief.away.startingPitcher.id,
    role: 'pitcher',
    inning: 2,
    sequence: 2,
    batting: 'home',
    afterPlateAppearances: 0,
    gamesOut: 1,
  });
  const reply = clubs.prepare({ ...openingState, inning: 2, batting: 'home' }, true);
  expect(
    reply.changes.some((change) => change.team === 'away' && change.incomingId === candidate.id),
  ).toBe(false);
});
