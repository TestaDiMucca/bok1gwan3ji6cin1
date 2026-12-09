import { expect, it } from 'vitest';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { AvailablePitcher, LineupPlayer } from '#models/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { activeFielders, createActiveClubs } from './active-clubs.ts';
import { openingState } from '#simulation/rules/game-flow';

const staff = {
  ...standardV8.staff,
  manager: { ...standardV8.staff.manager, hookThreshold: 0, preservation: 0 },
};
const { home } = exhibitionFixture;
const lineup: LineupPlayer[] = [
  ...home.lineup.filter(({ position }) => position !== 'DH'),
  { ...home.startingPitcher, position: 'P' },
];
const arm: AvailablePitcher = {
  ...home.startingPitcher,
  id: 'relief-one',
  workloadRole: 'short',
  repertoire: [{ kind: 'fastball', velocity: 94 }],
};
const nonDh = {
  ...exhibitionFixture,
  rules: { ...exhibitionFixture.rules, designatedHitter: false },
};

it('records both legs of a double switch and delays the new pitcher without advancing the batting cursor', () => {
  const slot = 4;
  const reserve = { ...lineup[slot], id: 'fresh-fielder' };
  const bulk = { ...arm, workloadRole: 'long' as const };
  const fixture = {
    ...nonDh,
    home: { ...home, lineup, available: { bench: [reserve], relief: [bulk] } },
  };
  const score = createScorecard(fixture, 3);
  const clubs = createActiveClubs(fixture, staff, score);
  const state = {
    ...openingState,
    inning: 7,
    outs: 1,
    nextBatter: { away: 0, home: 8 },
    bases: [fixture.away.lineup[0].id, null, null],
  } as const;
  for (let faced = 0; faced < 2; faced++) clubs.settle('home', 0, true, false);
  expect(clubs.prepare(state, true).changes).toEqual([]);
  clubs.settle('home', 0, true, false);
  const changed = clubs.prepare(state, true);
  expect(changed.state).toEqual(state);
  expect(changed.changes).toEqual([
    {
      team: 'home',
      slot,
      outgoingId: lineup[slot].id,
      incomingId: arm.id,
      position: 'P',
      reason: 'doubleSwitch',
    },
    {
      team: 'home',
      slot: 8,
      outgoingId: home.startingPitcher.id,
      incomingId: reserve.id,
      position: reserve.position,
      reason: 'doubleSwitch',
    },
  ]);
  const team = clubs.fixture().home;
  expect(team.lineup[8].id).toBe(reserve.id);
  expect(team.lineup[slot].id).toBe(arm.id);
  expect(new Set(Object.values(activeFielders(team))).size).toBe(9);
  expect(score.boxScore().home.pitchingAppearances?.map(({ playerId }) => playerId)).toEqual([
    home.startingPitcher.id,
    arm.id,
  ]);
  expect(score.boxScore().home.battingOrder).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ playerId: arm.id, slot }),
      expect.objectContaining({ playerId: reserve.id, slot: 8 }),
    ]),
  );
});

it.each([true, false])(
  'prefers an available bench hitter for a late reliever only with a replacement arm (%s)',
  (hasArm) => {
    const next = { ...arm, id: 'relief-two' };
    const hitter = {
      ...home.lineup.find(({ position }) => position === 'DH')!,
      id: 'dh-only-hitter',
      trainedPositions: [],
    };
    const fixture = {
      ...nonDh,
      home: {
        ...home,
        lineup,
        available: { bench: [hitter], relief: hasArm ? [arm, next] : [arm] },
      },
    };
    const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
    clubs.settle('home', 0, true, true);
    expect(
      clubs
        .prepare({ ...openingState, inning: 6 }, true)
        .changes.map(({ incomingId }) => incomingId),
    ).toEqual([arm.id]);
    clubs.settle('home', 0, true, true);
    const batting = {
      ...openingState,
      inning: 6,
      batting: 'home',
      nextBatter: { away: 0, home: 8 },
      runs: { away: 0, home: 2 },
    } as const;
    const move = clubs.prepare(batting, true).changes;
    expect(move.map(({ incomingId }) => incomingId)).toEqual(hasArm ? [hitter.id] : []);
    if (hasArm) {
      const defense = clubs.prepare({ ...openingState, inning: 7 }, true);
      expect(defense.changes).toMatchObject([
        { slot: 8, incomingId: next.id, outgoingId: hitter.id, reason: 'pitcherSlot' },
      ]);
    }
  },
);
