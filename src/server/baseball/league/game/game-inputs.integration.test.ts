import { expect, it } from 'vitest';
import { standardLineupPolicy } from '#data/simulation/lineup-policy';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { generateLeague } from '#server/world/seeding/league';
import { simulateGame } from '#simulation/game';
import { randomFor } from '#helpers/generation/selection';
import { chooseGameModifier } from '#simulation/differentiation/game-modifiers';
import { leagueGameInputs, prepareStartingCard } from './game-inputs.ts';
import { startingCard } from './starting-card.ts';
import { emergencyStartingCard } from './emergency-card.ts';
import type { StaffTuning } from '#simulation/models/manager-policy';
import { createActiveClubs } from '#simulation/rules/substitutions/active-clubs';
import { createScorecard } from '#simulation/scoring/score-game';
import { openingState } from '#simulation/rules/game-flow';
import { battingValue } from '#simulation/decisions/managers/manager';
import { standardV20 } from '#data/simulation/profiles/slice1/standard-v20';
import { battingOrder } from '#simulation/rules/assignments';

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

it('applies Tinker ordering to the frozen non-DH starting card', () => {
  const roster = {
    ...away,
    team: {
      ...away.team,
      managerQuirks: [{ key: 'tinker' as const, strength: 1 }],
      managerQuirkTuning: standardV20.managerQuirkTuning,
    },
  };
  const seed = Array.from({ length: 100 }, (_, index) => index).find(
    (value) => randomFor(value, `manager/${roster.team.id}/tinker-weakest-eighth-v1`)() < 0.9,
  )!;
  const input = {
    ...leagueGame,
    away: { ...leagueGame.away, roster },
    seed,
    engine: 9,
    tuningProfile: 'standard-v20',
    lineupPolicy: standardLineupPolicy,
  } as const;
  const frozen = leagueGameInputs(input);
  expect(battingOrder(frozen.fixture.away)[7]?.id).toBe(frozen.fixture.away.startingPitcher.id);
  expect(frozen.fixture.away.openingChanges).toContainEqual(
    expect.objectContaining({ reason: 'battingOrder', battingSlot: 8 }),
  );
  expect(leagueGameInputs(input).fixture.away).toEqual(frozen.fixture.away);
  expect(simulateGame(frozen.fixture, frozen.pitchers, frozen.tuning, 9)).toBeDefined();
  const continuous = leagueGameInputs({
    ...input,
    rules: { ...input.rules, continuousBattingOrder: true },
  });
  expect(
    continuous.fixture.away.openingChanges?.some((change) => change.battingSlot === 8),
  ).not.toBe(true);
});

it('usually bats the weakest non-DH hitter ninth without fixing the pitcher to that slot', () => {
  const weak = away.lineup.find(({ position }) => position === 'C')!;
  const roster = {
    ...away,
    team: { ...away.team, managerQuirks: [] },
    lineup: away.lineup.map((player) => ({
      ...player,
      traits: { ...player.traits, reads: player.id === weak.id ? -1 : 1 },
      battingProfile: {
        ...player.battingProfile,
        contact: player.id === weak.id ? -1 : 0.8,
        power: player.id === weak.id ? -1 : 0.8,
      },
    })),
    rotation: away.rotation.map((pitcher) => ({
      ...pitcher,
      traits: { ...pitcher.traits, reads: 1 },
      battingProfile: { ...pitcher.battingProfile, contact: 1, power: 1 },
    })),
  };
  const seedFor = (selected: boolean) =>
    Array.from({ length: 100 }, (_, index) => index).find(
      (seed) => randomFor(seed, `manager/${roster.team.id}/weakest-ninth-v1`)() < 0.85 === selected,
    )!;
  const request = {
    ...leagueGame,
    away: { ...leagueGame.away, roster },
    engine: 9,
    tuningProfile: 'standard-v20',
    lineupPolicy: standardV20.lineup,
  } as const;
  const selected = leagueGameInputs({ ...request, seed: seedFor(true) });
  expect(battingOrder(selected.fixture.away)[8]?.id).toBe(weak.id);
  expect(battingOrder(selected.fixture.away)[8]?.id).not.toBe(
    selected.fixture.away.startingPitcher.id,
  );
  expect(simulateGame(selected.fixture, selected.pitchers, selected.tuning, 9)).toBeDefined();
  const unselected = leagueGameInputs({ ...request, seed: seedFor(false) });
  expect(battingOrder(unselected.fixture.away)[8]?.id).toBe(
    unselected.fixture.away.startingPitcher.id,
  );
});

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

it('freezes Moon regulation and mercy settings into the shared game fixture', () => {
  const rules = {
    ...leagueGame.rules,
    regulationInnings: 7,
    mercyRule: { runsAhead: 10, afterInning: 5, postseason: true },
  };
  const result = leagueGameInputs({ ...leagueGame, rules });
  expect(result.fixture.rules).toMatchObject({ regulationInnings: 7, mercyRule: rules.mercyRule });
});

it('freezes a general DH slot separately from the covered fielder', () => {
  const roster = {
    ...away,
    lineup: away.lineup.map((player) =>
      player.position === 'DH' ? { ...player, twoWay: undefined } : player,
    ),
  };
  const input = leagueGameInputs({
    ...leagueGame,
    engine: 9,
    tuningProfile: 'standard-v16',
    away: { ...leagueGame.away, roster },
    rules: {
      ...leagueGame.rules,
      designatedHitter: true,
      generalDesignatedHitter: true,
    },
  });
  const club = input.fixture.away;
  const assignments = club.assignments!;
  const originalDh = away.lineup.find(({ position }) => position === 'DH')!;
  const covered = assignments.dh!;
  const coveredSlot = club.lineup.findIndex(({ position }) => position === covered.coveredPosition);

  expect(assignments.pitcherSlot).toBe(coveredSlot);
  expect(covered.coveredPosition).not.toBe('P');
  expect(assignments.battingOrder[coveredSlot]).toBe(club.startingPitcher.id);
  expect(assignments.dh?.slot).toBe(club.lineup.findIndex(({ id }) => id === originalDh.id));
  expect(club.lineup[assignments.dh!.slot]).toMatchObject({ id: originalDh.id, position: 'DH' });
  expect(assignments.fielders[covered.coveredPosition]).toBe(covered.coveredPlayerId);
  expect(club.available?.bench.some(({ id }) => id === covered.coveredPlayerId)).toBe(true);

  const result = simulateGame(input.fixture, input.pitchers, input.tuning, 9);
  const batters = result.away.batting.map(({ playerId }) => playerId);
  expect(batters).toContain(club.startingPitcher.id);
  expect(batters).toContain(originalDh.id);
  expect(batters).not.toContain(covered.coveredPlayerId);

  const frozen = { ...input, engine: 9 as const };
  const live = createPlayback(frozen);
  const resumed = createPlayback(JSON.parse(JSON.stringify(frozen)));
  for (let cursor = 0; cursor < 40; cursor++) expect(resumed.advance()).toEqual(live.advance());
  expect(JSON.stringify(resumed.snapshot())).toBe(JSON.stringify(live.snapshot()));
});

it('does not expose a two-way DH as relief when the DH covers a position player', () => {
  const rotationPitcher = away.rotation[2];
  const lineup = away.lineup.map((player) => {
    if (player.position === 'DH')
      return {
        ...player,
        twoWay: {
          role: 'pitcher' as const,
          repertoire: rotationPitcher.repertoire,
          pitchingProfile: rotationPitcher.pitchingProfile!,
        },
      };
    if (player.position === 'CF')
      return {
        ...player,
        battingProfile: { ...player.battingProfile, contact: -1, power: -1 },
        traits: { ...player.traits, reads: -1 },
      };
    return player;
  });
  const dh = lineup.find(({ position }) => position === 'DH')!;
  const input = leagueGameInputs({
    ...leagueGame,
    engine: 9,
    tuningProfile: 'standard-v16',
    away: { ...leagueGame.away, roster: { ...away, lineup } },
    rules: {
      ...leagueGame.rules,
      designatedHitter: true,
      generalDesignatedHitter: true,
    },
  });
  const club = input.fixture.away;

  expect(club.assignments?.dh?.coveredPosition).not.toBe('P');
  expect(club.available?.relief.some(({ id }) => id === dh.id)).toBe(false);
});

it('uses a pitcher-eligible DH to cover P and keeps the DH batting slot through a pitching change', () => {
  const rotationPitcher = away.rotation[2];
  const strongLineup = away.lineup.map((player) => ({
    ...player,
    traits: { ...player.traits, reads: 1 },
    battingProfile: { ...player.battingProfile, contact: 1, power: 1 },
  }));
  const dh = strongLineup.find(({ position }) => position === 'DH')!;
  const pitcherDh = {
    ...dh,
    twoWay: {
      role: 'pitcher' as const,
      repertoire: rotationPitcher.repertoire,
      pitchingProfile: rotationPitcher.pitchingProfile!,
    },
  };
  const roster = {
    ...away,
    lineup: strongLineup.map((player) => (player.id === dh.id ? pitcherDh : player)),
  };
  const input = leagueGameInputs({
    ...leagueGame,
    engine: 9,
    tuningProfile: 'standard-v16',
    away: { ...leagueGame.away, roster },
    rules: {
      ...leagueGame.rules,
      designatedHitter: true,
      generalDesignatedHitter: true,
    },
  });
  const team = input.fixture.away;
  const dhSlot = team.lineup.findIndex(({ id }) => id === dh.id);
  const assignments = team.assignments!;
  const nextArm = team.available?.relief.find(({ id }) => id !== dh.id);
  if (!nextArm) throw new Error('The rotation must provide a replacement arm.');

  expect(assignments.dh).toEqual({
    slot: dhSlot,
    coveredPosition: 'P',
    coveredPlayerId: team.startingPitcher.id,
  });
  expect(assignments.pitcherSlot).toBeUndefined();
  expect(assignments.battingOrder.filter((id) => id === dh.id)).toHaveLength(1);
  const dhArm = team.available?.relief.find(({ id }) => id === dh.id);
  expect(dhArm).toMatchObject({
    repertoire: pitcherDh.twoWay.repertoire,
    pitchingProfile: pitcherDh.twoWay.pitchingProfile,
    trainedPitcher: false,
  });

  const pitcherOnly = {
    ...input.fixture,
    away: {
      ...team,
      available: { bench: team.available?.bench ?? [], relief: [dhArm!] },
    },
  };
  const clubs = createActiveClubs(
    pitcherOnly,
    input.tuning.staff as StaffTuning,
    createScorecard(pitcherOnly, 5),
  );
  clubs.injure({
    sequence: 1,
    inning: 1,
    batting: 'home',
    afterPlateAppearances: 0,
    side: 'away',
    playerId: team.startingPitcher.id,
    role: 'pitcher',
    gamesOut: 5,
  });
  const prepared = clubs.prepare({ ...openingState, batting: 'home' }, true);
  const active = clubs.fixture().away;
  expect(prepared.forfeit).toBeUndefined();
  expect(prepared.changes).toContainEqual(
    expect.objectContaining({ incomingId: dh.id, position: 'P', reason: 'dhLost' }),
  );
  expect(active.startingPitcher.id).toBe(dh.id);
  expect(active.assignments?.dh).toBeUndefined();
  expect(active.assignments?.fielders.P).toBe(dh.id);
  expect(active.assignments?.pitcherSlot).toBe(dhSlot);
  expect(active.assignments?.battingOrder[dhSlot]).toBe(dh.id);
  expect(active.lineup[dhSlot]).toMatchObject({ id: dh.id, position: 'P' });
  expect(clubs.fixture().away.assignments?.battingOrder.filter((id) => id === dh.id)).toHaveLength(
    1,
  );

  const recoveredFixture = {
    ...pitcherOnly,
    away: {
      ...active,
      available: { bench: active.available?.bench ?? [], relief: [nextArm] },
    },
  };
  const recovered = createActiveClubs(
    recoveredFixture,
    input.tuning.staff as StaffTuning,
    createScorecard(recoveredFixture, 5),
  );
  recovered.injure({
    sequence: 2,
    inning: 1,
    batting: 'home',
    afterPlateAppearances: 0,
    side: 'away',
    playerId: dh.id,
    role: 'pitcher',
    gamesOut: 5,
  });
  const secondChange = recovered.prepare({ ...openingState, batting: 'home' }, true);
  expect(secondChange.changes).toContainEqual(
    expect.objectContaining({ outgoingId: dh.id, incomingId: nextArm.id, slot: dhSlot }),
  );
  expect(recovered.fixture().away.assignments?.pitcherSlot).toBe(dhSlot);
  expect(recovered.fixture().away.assignments?.fielders.P).toBe(nextArm.id);

  const workloadLimited = leagueGameInputs({
    ...leagueGame,
    engine: 9,
    tuningProfile: 'standard-v16',
    away: {
      ...leagueGame.away,
      roster,
      recentPitches: new Map([[dh.id, 1_000]]),
    },
    rules: {
      ...leagueGame.rules,
      designatedHitter: true,
      generalDesignatedHitter: true,
    },
  }).fixture.away;
  expect(workloadLimited.assignments?.dh?.coveredPosition).not.toBe('P');
  expect(workloadLimited.available?.relief.some(({ id }) => id === dh.id)).toBe(false);

  const emergencyFixture = {
    ...input.fixture,
    away: {
      ...workloadLimited,
      available: { bench: workloadLimited.available?.bench ?? [], relief: [] },
    },
  };
  const emergencyClubs = createActiveClubs(
    emergencyFixture,
    input.tuning.staff as StaffTuning,
    createScorecard(emergencyFixture, 5),
    true,
  );
  emergencyClubs.injure({
    sequence: 1,
    inning: 1,
    batting: 'home',
    afterPlateAppearances: 0,
    side: 'away',
    playerId: workloadLimited.startingPitcher.id,
    role: 'pitcher',
    gamesOut: 5,
  });
  const emergencyChange = emergencyClubs.prepare({ ...openingState, batting: 'home' }, true);
  expect(emergencyChange.forfeit).toBeUndefined();
  expect(emergencyClubs.fixture().away.startingPitcher.id).not.toBe(dh.id);
});

it('keeps a native pitcher selected as DH available for P only within workload', () => {
  const dh = away.lineup.find(({ position }) => position === 'DH')!;
  const battingProfile = { contact: 1, power: 1 };
  const native = {
    ...away.bullpen[0],
    id: dh.id,
    seasonStats: null,
    trainedPitcher: true,
    traits: { ...dh.traits, reads: 1 },
    twoWay: {
      role: 'batter' as const,
      position: 'DH' as const,
      bats: 'right' as const,
      battingProfile,
      penaltyScale: 0.5,
    },
  };
  const lineup = away.lineup.map((player) =>
    player.id === dh.id
      ? { ...native, position: 'DH' as const, battingProfile, bats: 'right' as const }
      : {
          ...player,
          traits: { ...player.traits, reads: 1 },
          battingProfile: { ...player.battingProfile, contact: 1, power: 1 },
        },
  );
  const roster = { ...away, lineup, bullpen: [native, ...away.bullpen.slice(1)] };
  const makeInput = (recent: number) =>
    leagueGameInputs({
      ...leagueGame,
      engine: 9,
      tuningProfile: 'standard-v16',
      away: { ...leagueGame.away, roster, recentPitches: new Map([[dh.id, recent]]) },
      rules: {
        ...leagueGame.rules,
        designatedHitter: true,
        generalDesignatedHitter: true,
      },
    }).fixture.away;
  const rested = makeInput(0);
  const tired = makeInput(1_000);

  expect(rested.assignments?.dh?.coveredPosition).toBe('P');
  expect(rested.available?.relief.some(({ id }) => id === dh.id)).toBe(true);
  expect(tired.assignments?.dh?.coveredPosition).not.toBe('P');
  expect(tired.available?.relief.some(({ id }) => id === dh.id)).toBe(false);
});

it('preserves general-DH field assignments for other fielder injuries', () => {
  const roster = {
    ...away,
    lineup: away.lineup.map((player) =>
      player.position === 'DH' ? { ...player, twoWay: undefined } : player,
    ),
  };
  const input = leagueGameInputs({
    ...leagueGame,
    engine: 9,
    tuningProfile: 'standard-v16',
    away: { ...leagueGame.away, roster },
    rules: {
      ...leagueGame.rules,
      designatedHitter: true,
      generalDesignatedHitter: true,
    },
  });
  const team = input.fixture.away;
  const assignment = team.assignments!.dh!;
  const target = Object.entries(team.assignments!.fielders).find(
    ([position]) => position !== 'P' && position !== assignment.coveredPosition,
  )!;
  const reserve = {
    ...team.lineup.find(({ position }) => position === target[0])!,
    id: 'general-dh-position-reserve',
  };
  const fixture = {
    ...input.fixture,
    away: {
      ...team,
      available: {
        bench: [
          reserve,
          ...team.available!.bench.filter(({ id }) => id === assignment.coveredPlayerId),
        ],
        relief: team.available?.relief ?? [],
      },
    },
  };
  const clubs = createActiveClubs(
    fixture,
    input.tuning.staff as StaffTuning,
    createScorecard(fixture, 5),
  );
  clubs.injure({
    sequence: 1,
    inning: 1,
    batting: 'home',
    afterPlateAppearances: 0,
    side: 'away',
    playerId: target[1],
    role: 'fielder',
    gamesOut: 5,
  });
  const prepared = clubs.prepare({ ...openingState, batting: 'home' }, true);
  const active = clubs.fixture().away;

  expect(prepared.forfeit).toBeUndefined();
  expect(active.assignments?.dh).toEqual(assignment);
  expect(active.assignments?.fielders[assignment.coveredPosition]).toBe(assignment.coveredPlayerId);
  expect(active.assignments?.fielders[target[0] as keyof typeof active.assignments.fielders]).toBe(
    reserve.id,
  );
  expect(active.lineup[assignment.slot]).toMatchObject({ position: 'DH' });
});

it('replaces an ejected covered fielder and keeps the general DH assignment', () => {
  const roster = {
    ...away,
    lineup: away.lineup.map((player) =>
      player.position === 'DH' ? { ...player, twoWay: undefined } : player,
    ),
  };
  const input = leagueGameInputs({
    ...leagueGame,
    engine: 9,
    tuningProfile: 'standard-v16',
    away: { ...leagueGame.away, roster },
    rules: {
      ...leagueGame.rules,
      designatedHitter: true,
      generalDesignatedHitter: true,
    },
  });
  const team = input.fixture.away;
  const assignment = team.assignments!.dh!;
  const covered = team.lineup.find(({ id }) => id === assignment.coveredPlayerId)!;
  const reserve = { ...covered, id: 'general-dh-ejection-reserve' };
  const fixture = {
    ...input.fixture,
    away: {
      ...team,
      available: { bench: [covered, reserve], relief: team.available?.relief ?? [] },
    },
  };
  const clubs = createActiveClubs(
    fixture,
    input.tuning.staff as StaffTuning,
    createScorecard(fixture, 5),
  );

  clubs.eject({
    side: 'away',
    playerId: covered.id,
    role: 'batter',
    reason: 'arguingCall',
  });
  const prepared = clubs.prepare({ ...openingState, batting: 'home' }, true);
  const active = clubs.fixture().away;

  expect(prepared.forfeit).toBeUndefined();
  expect(prepared.changes).toContainEqual(
    expect.objectContaining({
      outgoingId: covered.id,
      incomingId: reserve.id,
      reason: 'ejectedPositionPlayer',
    }),
  );
  expect(active.assignments?.dh).toEqual(assignment);
  expect(active.assignments?.fielders[assignment.coveredPosition]).toBe(reserve.id);
});

it('ends the general DH only when they enter their covered fielding position', () => {
  const roster = {
    ...away,
    lineup: away.lineup.map((player) =>
      player.position === 'DH' ? { ...player, twoWay: undefined } : player,
    ),
  };
  const input = leagueGameInputs({
    ...leagueGame,
    engine: 9,
    tuningProfile: 'standard-v16',
    away: { ...leagueGame.away, roster },
    rules: {
      ...leagueGame.rules,
      designatedHitter: true,
      generalDesignatedHitter: true,
    },
  });
  const team = input.fixture.away;
  const assignment = team.assignments!.dh!;
  const fixture = {
    ...input.fixture,
    away: {
      ...team,
      available: {
        bench: team.available!.bench.filter(({ id }) => id === assignment.coveredPlayerId),
        relief: team.available?.relief ?? [],
      },
    },
  };
  const clubs = createActiveClubs(
    fixture,
    input.tuning.staff as StaffTuning,
    createScorecard(fixture, 5),
  );
  clubs.injure({
    sequence: 1,
    inning: 1,
    batting: 'home',
    afterPlateAppearances: 0,
    side: 'away',
    playerId: assignment.coveredPlayerId,
    role: 'fielder',
    gamesOut: 5,
  });
  const prepared = clubs.prepare({ ...openingState, batting: 'home' }, true);
  const active = clubs.fixture().away;
  const dhId = input.fixture.away.lineup[assignment.slot].id;

  expect(prepared.forfeit).toBeUndefined();
  expect(prepared.changes).toContainEqual(
    expect.objectContaining({ incomingId: dhId, slot: assignment.slot, reason: 'dhLost' }),
  );
  expect(active.assignments?.dh).toBeUndefined();
  expect(active.assignments?.battingOrder[assignment.slot]).toBe(dhId);
  expect(active.assignments?.fielders[assignment.coveredPosition]).toBe(dhId);
  expect(active.lineup[assignment.slot]).toMatchObject({
    id: dhId,
    position: assignment.coveredPosition,
  });
});

it('replaces a general-DH hitter without changing the covered defender', () => {
  const roster = {
    ...away,
    lineup: away.lineup.map((player) =>
      player.position === 'DH' ? { ...player, twoWay: undefined } : player,
    ),
  };
  const input = leagueGameInputs({
    ...leagueGame,
    engine: 9,
    tuningProfile: 'standard-v16',
    away: { ...leagueGame.away, roster },
    rules: {
      ...leagueGame.rules,
      designatedHitter: true,
      generalDesignatedHitter: true,
    },
  });
  const team = input.fixture.away;
  const assignment = team.assignments!.dh!;
  const oldDh = team.lineup[assignment.slot];
  const reserve = {
    ...team.lineup.find(({ position }) => position !== 'DH' && position !== 'P')!,
    id: 'general-dh-hitter-reserve',
  };
  const fixture = {
    ...input.fixture,
    away: {
      ...team,
      available: {
        bench: [
          reserve,
          ...team.available!.bench.filter(({ id }) => id === assignment.coveredPlayerId),
        ],
        relief: team.available?.relief ?? [],
      },
    },
  };
  const clubs = createActiveClubs(
    fixture,
    input.tuning.staff as StaffTuning,
    createScorecard(fixture, 5),
  );
  clubs.injure({
    sequence: 1,
    inning: 1,
    batting: 'home',
    afterPlateAppearances: 0,
    side: 'away',
    playerId: oldDh.id,
    role: 'batter',
    gamesOut: 5,
  });
  const prepared = clubs.prepare({ ...openingState, batting: 'home' }, true);
  const active = clubs.fixture().away;

  expect(prepared.forfeit).toBeUndefined();
  expect(active.assignments?.dh).toEqual(assignment);
  expect(active.assignments?.fielders[assignment.coveredPosition]).toBe(assignment.coveredPlayerId);
  expect(active.lineup[assignment.slot]).toMatchObject({ id: reserve.id, position: 'DH' });
});

it('freezes every healthy continuous-order batter once, including the pitcher and bench', () => {
  const input = leagueGameInputs({
    ...leagueGame,
    engine: 9,
    tuningProfile: 'standard-v16',
    rules: { ...leagueGame.rules, designatedHitter: false, continuousBattingOrder: true },
  });
  const { fixture } = input;

  for (const side of ['away', 'home'] as const) {
    const club = fixture[side];
    const order = club.assignments!.battingOrder;
    const expected = [
      ...club.lineup.map(({ id }) => id),
      ...(club.available?.bench ?? []).map(({ id }) => id),
    ];
    expect(club.assignments?.continuousOrder).toBe(true);
    expect([...order].sort()).toEqual([...new Set(expected)].sort());
    expect(order.filter((id) => id === club.startingPitcher.id)).toHaveLength(1);
    expect(club.assignments?.pitcherSlot).toBe(order.indexOf(club.startingPitcher.id));
    expect(Object.values(club.assignments!.fielders)).toHaveLength(9);
  }

  const result = simulateGame(fixture, input.pitchers, input.tuning, 9);
  for (const side of ['away', 'home'] as const) {
    const club = fixture[side];
    const fielders = new Set(Object.values(club.assignments!.fielders));
    const benchIds = fixture[side].available?.bench.map(({ id }) => id) ?? [];
    const extraHitters = benchIds.filter((id) => !fielders.has(id));
    expect(extraHitters.length).toBeGreaterThan(0);
    for (const id of extraHitters) {
      expect(result[side].battingOrder?.find(({ playerId }) => playerId === id)?.roles[0]).toBe(
        'DH',
      );
      expect(result[side].fielding).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            playerId: id,
            position: 'DH',
            games: 1,
            starts: 1,
            outs: 0,
            putouts: 0,
            assists: 0,
            errors: 0,
            doublePlays: 0,
          }),
        ]),
      );
    }
    expect(
      result.plays.some((play) => play.batting === side && benchIds.includes(play.batterId)),
    ).toBe(true);
  }
});

it('ranks extra hitters with the fielders without changing defensive assignments', () => {
  const extra = {
    ...away.bench[0],
    battingProfile: { ...away.bench[0].battingProfile, contact: 1, power: 1 },
  };
  const roster = {
    ...away,
    lineup: away.lineup.map((player) => ({
      ...player,
      battingProfile: { ...player.battingProfile, contact: -1, power: -1 },
    })),
    bench: [extra, ...away.bench.slice(1)],
  };
  const input = leagueGameInputs({
    ...leagueGame,
    engine: 9,
    tuningProfile: 'standard-v16',
    away: { ...leagueGame.away, roster },
    rules: { ...leagueGame.rules, designatedHitter: false, continuousBattingOrder: true },
  });
  const club = input.fixture.away;
  const order = club.assignments!.battingOrder;
  const players = new Map([...club.lineup, ...(club.available?.bench ?? [])].map((p) => [p.id, p]));
  expect(order[0]).toBe(extra.id);
  expect(Object.values(club.assignments!.fielders)).not.toContain(extra.id);
  for (const player of club.lineup) {
    expect(Object.entries(club.assignments!.fielders)).toContainEqual([player.position, player.id]);
  }
  expect(order.map((id) => battingValue(players.get(id!)!))).toEqual(
    [...order].map((id) => battingValue(players.get(id!)!)).sort((a, b) => b - a),
  );
  expect(club.assignments!.pitcherSlot).toBe(order.indexOf(club.startingPitcher.id));
});

it('uses only game-earned pitcher batting familiarity for Moon cards', () => {
  const pitcher = away.rotation[0];
  const card = prepareStartingCard(
    {
      roster: away,
      gameNumber: 1,
      nonDhHome: true,
      pitcherBattingExperienceOnly: true,
      pitcherBatting: new Map([[pitcher.id, 16]]),
    },
    false,
    false,
  );
  expect(card.club.startingPitcher.pitcherBattingFamiliarity).toBeCloseTo(0.2);

  const established = prepareStartingCard(
    { roster: away, gameNumber: 1, nonDhHome: true, pitcherBatting: new Map([[pitcher.id, 16]]) },
    false,
    false,
  );
  expect(established.club.startingPitcher.pitcherBattingFamiliarity).toBeCloseTo(0.55);
});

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

it('keeps the DH when an unavailable catcher leaves nine available hitters', () => {
  const catcher = away.lineup.find(({ position }) => position === 'C')!;
  const roster = {
    ...away,
    bench: [away.bench[0]],
    injuredList: [{ ...catcher, gamesRemaining: 2 }],
  };
  const { club } = emergencyStartingCard(roster, 0, true, new Map());
  expect(club.lineup).toHaveLength(9);
  expect(club.lineup.some(({ position }) => position === 'DH')).toBe(true);
  expect(club.lineup.some(({ position, id }) => position === 'P' || id === catcher.id)).toBe(false);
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
