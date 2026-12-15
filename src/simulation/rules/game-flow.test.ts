import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { ExhibitionFixture } from '#models/exhibition';
import type { IncidentDetail, RunnerPlayEvent } from '#models/game-result';
import {
  applyAutomaticOut,
  applyPlay,
  applyPrePitchIncident,
  applyRunnerPlay,
  openingState,
  type GameState,
} from './game-flow.ts';
import { resolvePlay } from './play-resolution.ts';

const fixture = {
  ...exhibitionFixture,
  rules: {
    ...exhibitionFixture.rules,
    regulationInnings: 7,
    mercyRule: { runsAhead: 5, afterInning: 7, postseason: false },
  },
};

function state(batting: GameState['batting'], runs: GameState['runs'], inning = 7): GameState {
  return {
    ...openingState,
    inning,
    batting,
    outs: 2,
    bases: ['runner', null, null],
    runs,
  };
}

function thirdOut(current: GameState, gameFixture: ExhibitionFixture = fixture) {
  return applyPlay(
    current,
    resolvePlay('groundout', { batterId: 'batter', bases: current.bases }),
    gameFixture,
  ).state;
}

it('ends after the top only when the home team leads by the inclusive margin', () => {
  const homeAhead = thirdOut(state('away', { away: 0, home: 5 }));
  expect(homeAhead).toMatchObject({ final: true, batting: 'away', inning: 7 });
  const awayAhead = thirdOut(state('away', { away: 5, home: 0 }));
  expect(awayAhead).toMatchObject({ final: false, batting: 'home', inning: 7 });
});

it('ends after the bottom when either team leads by the margin', () => {
  expect(thirdOut(state('home', { away: 0, home: 5 }))).toMatchObject({ final: true });
  expect(thirdOut(state('home', { away: 5, home: 0 }))).toMatchObject({ final: true });
  const nineInningFixture = { ...fixture, rules: { ...fixture.rules, regulationInnings: 9 } };
  expect(thirdOut(state('home', { away: 4, home: 0 }), nineInningFixture)).toMatchObject({
    final: false,
    batting: 'away',
    inning: 8,
  });
});

it('waits for the configured inning and a completed half, and respects postseason opt-in', () => {
  expect(thirdOut(state('home', { away: 0, home: 5 }, 6))).toMatchObject({
    final: false,
    batting: 'away',
    inning: 7,
  });
  const oneOut: GameState = {
    ...state('away', { away: 0, home: 4 }),
    outs: 1,
    bases: [null, null, null],
  };
  expect(
    applyPlay(oneOut, resolvePlay('homeRun', { batterId: 'batter', bases: oneOut.bases }), fixture)
      .state,
  ).toMatchObject({ final: false, outs: 1 });
  const postseason = {
    ...fixture,
    competitionPhase: 'postseason' as const,
    rules: { ...fixture.rules, regulationInnings: 9 },
  };
  const noPostseasonMercy = applyPlay(
    state('away', { away: 0, home: 5 }, 7),
    resolvePlay('groundout', { batterId: 'batter', bases: ['runner', null, null] }),
    postseason,
  ).state;
  expect(noPostseasonMercy).toMatchObject({ final: false, batting: 'home' });
  const allowed = {
    ...postseason,
    rules: { ...postseason.rules, mercyRule: { ...postseason.rules.mercyRule, postseason: true } },
  };
  expect(
    applyPlay(
      state('away', { away: 0, home: 5 }),
      resolvePlay('groundout', { batterId: 'batter', bases: ['runner', null, null] }),
      allowed,
    ).state.final,
  ).toBe(true);
});

it('keeps ordinary regulation and walk-off endings when no mercy rule applies', () => {
  const ordinary = {
    ...fixture,
    rules: { ...fixture.rules, regulationInnings: 9, mercyRule: undefined },
  };
  expect(thirdOut(state('away', { away: 0, home: 1 }, 9), ordinary)).toMatchObject({
    final: true,
    inning: 9,
  });
  expect(
    applyPlay(
      state('home', { away: 0, home: 0 }, 9),
      resolvePlay('homeRun', { batterId: 'batter', bases: ['runner', null, null] }),
      ordinary,
    ).state,
  ).toMatchObject({ final: true, runs: { away: 0, home: 2 } });
  expect(thirdOut(state('away', { away: 0, home: 5 }, 5), ordinary)).toMatchObject({
    final: false,
    batting: 'home',
    inning: 5,
  });
});

it('applies mercy endings after runner-only and pre-pitch third outs', () => {
  const current = state('away', { away: 0, home: 5 });
  const runnerPlay: RunnerPlayEvent = {
    inning: 7,
    batting: 'away',
    runnerId: 'runner',
    from: 1,
    to: 2,
    outcome: 'caughtStealing',
    thrown: true,
    defense: [],
    afterPlateAppearances: 1,
  };
  expect(applyRunnerPlay(current, runnerPlay, fixture).state.final).toBe(true);
  const incident: IncidentDetail = {
    kind: 'pickoff',
    inning: 7,
    batting: 'away',
    pitcherId: 'pitcher',
    actions: [{ type: 'out', runnerId: 'runner', from: 1, at: 1 }],
    defense: [],
  };
  expect(applyPrePitchIncident(current, incident, fixture).state.final).toBe(true);
});

it('advances a vacant slot as an out through the shared half-inning transition', () => {
  const battingOrder = [null, ...fixture.away.lineup.slice(1).map(({ id }) => id)];
  const vacantFixture = {
    ...fixture,
    away: { ...fixture.away, assignments: { battingOrder, fielders: {} } },
  };
  const result = applyAutomaticOut(state('away', { away: 0, home: 5 }), vacantFixture);

  expect(result.state).toMatchObject({
    final: true,
    batting: 'away',
    inning: 7,
    outs: 3,
    nextBatter: { away: 1 },
    bases: [null, null, null],
  });
});

it('skips vacant order slots when assigning an extra-inning automatic runner', () => {
  const order = [null, ...fixture.away.lineup.slice(1).map(({ id }) => id)];
  const extraInningFixture = {
    ...fixture,
    rules: { ...fixture.rules, automaticRunner: true, mercyRule: undefined },
    away: { ...fixture.away, assignments: { battingOrder: order, fielders: {} } },
  };
  const endOfBottom = {
    ...state('home', { away: 0, home: 0 }, 9),
    nextBatter: { away: 1, home: 0 },
  };
  const result = applyAutomaticOut(endOfBottom, extraInningFixture).state;

  expect(result).toMatchObject({ inning: 10, batting: 'away', outs: 0 });
  expect(result.bases[1]).toBe(order.at(-1));
});
