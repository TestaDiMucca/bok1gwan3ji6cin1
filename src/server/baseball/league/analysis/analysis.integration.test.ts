import { doldrumsTuning } from '#data/differentiation/doldrums-tuning';
import { newQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import { standardV24 } from '#data/simulation/profiles/slice1/standard-v24';
import { standardV7 } from '#data/simulation/profiles/standard-v7';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { standardV12 } from '#data/simulation/profiles/slice1/standard-v12';
import {
  managerGameDecisionTuning,
  managerStrategyTuning,
} from '#data/simulation/managers/strategy';
import { differentiationPolicy } from '#data/differentiation/policy';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { freezeClubAnalysis } from './pregame.ts';
import { expect, it } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import type { GameResult, TeamBoxScore } from '#models/game-result';
import { performanceSamples, teamPerformanceSample } from './recent-performance.ts';
import { clubAppearances, playedInnings, postgameReviewWrites } from './postgame.ts';
import { neutralManagerTraits } from '#models/league/manager';
import { strategyPolicy } from '#simulation/decisions/managers/strategy/policy';
import { standardLineupPolicy } from '#data/simulation/lineup-policy';
import { standardV18 } from '#data/simulation/profiles/slice1/standard-v18';

const box = createScorecard(exhibitionFixture, 3).boxScore();

it('applies manager team form after the fifth win and advances it by innings', () => {
  const team = exhibitionFixture.away;
  const traits = { ...neutralManagerTraits, tactics: 1, leadership: 1 };
  const managerStrategy = {
    managerId: 'manager',
    traits,
    policy: strategyPolicy(standardLineupPolicy, standardV18.managerStrategy, traits),
  };
  const input = {
    seasonId: 'test',
    clubId: team.id,
    subjects: {
      team: {
        modifiers: [{ kind: 'cold' as const, magnitude: 0.1, remainingInnings: 27 }],
        cooldown: 0,
        appearances: 0,
      },
    },
    starts: {},
    samples: {},
    recommendations: [],
    pepTalkCooldown: 0,
    teamStreak: { winning: true, games: 4 },
  };
  const result: GameResult = {
    ...box,
    plays: [],
    away: {
      ...box.away,
      runs: 4,
      innings: [4],
      pitching: { ...box.away.pitching, pitches: 10, outs: 3 },
    },
    home: {
      ...box.home,
      runs: 1,
      innings: [1],
      pitching: { ...box.home.pitching, pitches: 10, outs: 3 },
    },
  };
  const frozen = {
    fixture: {
      ...exhibitionFixture,
      away: { ...team, managerStrategy },
      differentiation: { modifiers: true, quirks: false },
    },
    pitchers: exhibitionPitching,
    tuning: standardV18,
    engine: 9 as const,
    analysis: { away: input, home: { ...input, subjects: {} } },
  } as unknown as FrozenGame;
  const read = (seed: number) =>
    JSON.parse(
      String(
        postgameReviewWrites('game', { ...frozen, fixture: { ...frozen.fixture, seed } }, result)[0]
          .values[3],
      ),
    );
  const review = Array.from({ length: 100 }, (_, seed) => read(seed)).find(
    (value) => value.subjects.team.modifiers[0]?.kind === 'hot',
  );
  expect(review.teamStreak).toEqual({ winning: true, games: 5 });
  expect(review.subjects.team.modifiers).toEqual([
    expect.objectContaining({ kind: 'hot', magnitude: 0.15 }),
  ]);
  const progressed = read(1);
  expect(progressed.subjects.team.modifiers[0].remainingInnings).toBeLessThan(46);
});

it('applies composure recovery to the frozen postgame player form only', () => {
  const target = { ...exhibitionFixture.away.lineup[0], traits: { composure: 1 } };
  const team = {
    ...exhibitionFixture.away,
    lineup: [target, ...exhibitionFixture.away.lineup.slice(1)],
  };
  const subjects = {
    [target.id]: {
      modifiers: [{ kind: 'cold' as const, magnitude: 0.1, remainingInnings: 27 }],
      cooldown: 30,
      appearances: 2,
    },
  };
  const input = {
    seasonId: 'test',
    clubId: team.id,
    subjects,
    starts: {},
    samples: {},
    recommendations: [],
    pepTalkCooldown: 0,
  };
  const frozen = {
    fixture: {
      ...exhibitionFixture,
      away: team,
      differentiation: { modifiers: true, quirks: false },
      differentiationPolicy,
    },
    pitchers: exhibitionPitching,
    tuning: {
      ...standardV12,
      v3: { ...standardV12.v3, composure: { ...standardV12.v3.composure, recoveryChance: 1 } },
    },
    engine: 9 as const,
    analysis: { away: input, home: { ...input, clubId: exhibitionFixture.home.id, subjects: {} } },
  };
  const result: GameResult = {
    ...box,
    plays: [],
    away: { ...box.away, innings: [0], pitching: { ...box.away.pitching, pitches: 10, outs: 3 } },
    home: { ...box.home, innings: [0], pitching: { ...box.home.pitching, pitches: 10, outs: 3 } },
  };
  const read = (value: FrozenGame, outcome = result) =>
    JSON.parse(String(postgameReviewWrites('game', value, outcome)[0].values[3])).subjects[
      target.id
    ];
  expect(read(frozen)).toEqual({ modifiers: [], cooldown: 29, appearances: 3 });
  expect(read({ ...frozen, tuning: standardV7 })).toMatchObject({ modifiers: [{ kind: 'cold' }] });
  expect(
    read({
      ...frozen,
      fixture: { ...frozen.fixture, differentiation: { modifiers: false, quirks: false } },
    }),
  ).toMatchObject({ modifiers: [{ kind: 'cold' }] });
  expect(read(frozen, { ...box, plays: [] })).toEqual(subjects[target.id]);
});

it('adds bounded manager Leadership to player cold recovery without extending hot form', () => {
  const target = { ...exhibitionFixture.away.lineup[0], traits: {} };
  const team = {
    ...exhibitionFixture.away,
    lineup: [target, ...exhibitionFixture.away.lineup.slice(1)],
  };
  const subject = {
    modifiers: [
      { kind: 'cold' as const, magnitude: 0.1, remainingInnings: 27 },
      { kind: 'hot' as const, magnitude: 0.1, remainingInnings: 27 },
    ],
    cooldown: 30,
    appearances: 2,
  };
  const input = {
    seasonId: 'test',
    clubId: team.id,
    subjects: { [target.id]: subject },
    starts: {},
    samples: {},
    recommendations: [],
    pepTalkCooldown: 0,
  };
  const traits = { ...neutralManagerTraits, leadership: 1 };
  const managerStrategy = {
    policy: strategyPolicy(
      standardLineupPolicy,
      { ...managerStrategyTuning, game: managerGameDecisionTuning },
      traits,
    ),
    managerId: null,
    managerRevision: 0,
    traits,
    plan: {
      version: 1 as const,
      baseline: 'test',
      managerId: null,
      managerRevision: 0,
      completedGames: 0,
      lineup: [],
      rotation: [],
      nextDue: [],
      changedAt: {},
    },
  };
  const frozen = {
    fixture: {
      ...exhibitionFixture,
      away: team,
      differentiation: { modifiers: true, quirks: false },
      differentiationPolicy,
    },
    pitchers: exhibitionPitching,
    tuning: {
      ...standardV12,
      v3: { ...standardV12.v3, composure: { ...standardV12.v3.composure, recoveryChance: 0 } },
    },
    engine: 9 as const,
    analysis: { away: input, home: { ...input, clubId: exhibitionFixture.home.id, subjects: {} } },
  };
  const result: GameResult = {
    ...box,
    plays: [],
    away: { ...box.away, innings: [0], pitching: { ...box.away.pitching, pitches: 10, outs: 3 } },
    home: { ...box.home, innings: [0], pitching: { ...box.home.pitching, pitches: 10, outs: 3 } },
  };
  const read = (value: FrozenGame) =>
    JSON.parse(String(postgameReviewWrites('game', value, result)[0].values[3])).subjects[
      target.id
    ] as typeof subject;
  const baseline = read(frozen).modifiers;
  expect(baseline.map(({ remainingInnings }) => remainingInnings)).toEqual([26, 26]);
  const supported = read({
    ...frozen,
    fixture: { ...frozen.fixture, away: { ...team, managerStrategy } },
  }).modifiers;
  expect(supported[0]?.remainingInnings).toBeCloseTo(25.6);
  expect(supported[1]?.remainingInnings).toBe(26);
  const capped = read({
    ...frozen,
    fixture: {
      ...frozen.fixture,
      away: {
        ...team,
        managerStrategy: {
          ...managerStrategy,
          policy: {
            ...managerStrategy.policy,
            game: { ...managerStrategy.policy.game!, leadershipRecovery: 0 },
          },
        },
      },
    },
  }).modifiers;
  expect(capped.map(({ remainingInnings }) => remainingInnings)).toEqual([26, 26]);
  const playerLeader = {
    ...team.lineup[1],
    quirks: [{ key: 'leader' as const, strength: 1 }],
  };
  const teamWithLeader = {
    ...team,
    lineup: [target, playerLeader, ...team.lineup.slice(2)],
  };
  const leaderOnly = read({
    ...frozen,
    fixture: { ...frozen.fixture, away: teamWithLeader },
  }).modifiers;
  const leaderAndManager = read({
    ...frozen,
    fixture: {
      ...frozen.fixture,
      away: { ...teamWithLeader, managerStrategy },
    },
  }).modifiers;
  expect(leaderOnly.map(({ remainingInnings }) => remainingInnings)).toEqual([24, 26]);
  expect(leaderAndManager).toEqual(leaderOnly);
});

it('pools club form by opportunities after centering batting and pitching on their own references', () => {
  const sample = teamPerformanceSample({
    hitter: { role: 'batter', opportunities: 50, production: 0.42, expected: 0.32 },
    pitcher: { role: 'pitcher', opportunities: 100, production: 0.68, expected: 0.68 },
  });
  expect(sample?.opportunities).toBe(150);
  expect(sample?.production).toBeCloseTo(0.1 / 3);
  expect(sample?.expected).toBe(0);
  expect(teamPerformanceSample({})).toBeUndefined();
});

it('keeps pitcher observations when a non-DH pitcher also has an empty or sparse batting line', () => {
  const playerId = exhibitionFixture.home.startingPitcher.id;
  const batting = {
    playerId,
    atBats: 2,
    runs: 0,
    hits: 0,
    runsBattedIn: 0,
    walks: 0,
    strikeouts: 2,
  };
  const pitching = {
    playerId,
    started: true,
    pitches: 85,
    outs: 18,
    hits: 4,
    walks: 1,
    runs: 2,
    strikeouts: 6,
    details: { strikes: 50, battersFaced: 24, homeRunsAllowed: 0, groundOuts: 8, airOuts: 4 },
  };
  const sample = performanceSamples([
    { ...box.home, batting: [batting], pitchingAppearances: [pitching] },
  ]);
  expect(sample[playerId]).toEqual({
    role: 'pitcher',
    opportunities: 23,
    production: 18 / 23,
    expected: 0.68,
  });
});

it('counts HBP and sacrifice flies in the on-base sample while preserving the role baseline', () => {
  const playerId = exhibitionFixture.home.lineup[0].id;
  const batting = {
    playerId,
    atBats: 2,
    runs: 0,
    hits: 1,
    runsBattedIn: 0,
    walks: 1,
    strikeouts: 0,
  };
  const sample = performanceSamples([
    {
      ...box.home,
      batting: [batting],
      pitchingAppearances: [],
      details: {
        batting: {
          [playerId]: {
            doubles: 0,
            triples: 0,
            homeRuns: 0,
            totalBases: 1,
            hitByPitch: 1,
            sacrificeFlies: 1,
          },
        },
        pitching: {},
      },
    },
  ]);
  expect(sample[playerId]).toEqual({
    role: 'batter',
    opportunities: 5,
    production: 3 / 5,
    expected: 0.32,
  });
});

it('counts only played half innings in a short game, a skipped home ninth, and extra innings', () => {
  const result = (away: TeamBoxScore['innings'], home: TeamBoxScore['innings']): GameResult => ({
    away: { ...box.away, innings: away },
    home: { ...box.home, innings: home },
    plays: [],
  });
  expect(
    playedInnings(
      result(
        [0, null, null, null, null, null, null, null, null],
        [0, null, null, null, null, null, null, null, null],
      ),
    ),
  ).toBe(1);
  expect(playedInnings(result(Array(9).fill(0), [...Array(8).fill(0), null]))).toBe(8.5);
  expect(playedInnings(result(Array(10).fill(0), Array(10).fill(0)))).toBe(10);
  expect(playedInnings(result(Array(9).fill(null), Array(9).fill(null)))).toBe(0);
});

it('credits starting lineup appearances in a played game while leaving unplayed forfeits empty', () => {
  const lineup = exhibitionFixture.away.lineup;
  expect([...clubAppearances(lineup, box.away, true)]).toEqual(lineup.map(({ id }) => id));
  expect(clubAppearances(lineup, box.away, false).size).toBe(0);
});

it('freezes Patient pacing on copies and advances an absent injured player clock without restarting postseason appearances', () => {
  using db = openLeagueDatabase();
  const team = {
    ...exhibitionFixture.away,
    lineup: exhibitionFixture.away.lineup.map((player, index) =>
      index === 0 ? { ...player, quirks: [{ key: 'patient' as const, strength: 1 }] } : player,
    ),
    startingPitcher: {
      ...exhibitionFixture.away.startingPitcher,
      pitchingProfile: {},
      quirks: [{ key: 'patient' as const, strength: 1 }],
    },
  };
  const input = {
    seasonId: 'test-season',
    clubId: team.id,
    subjects: {
      injured: {
        modifiers: [{ kind: 'cold' as const, magnitude: 0.1, remainingInnings: 27 }],
        cooldown: 30,
        appearances: 7,
      },
    },
    starts: {},
    samples: {},
    recommendations: [],
    pepTalkCooldown: 0,
  };
  const original = JSON.stringify(team);
  const on = freezeClubAnalysis(db, team, input, 1, { modifiers: true, quirks: true });
  expect(on.club.lineup[0].battingProfile?.boxSetup).toBeCloseTo(
    (team.lineup[0].battingProfile?.boxSetup ?? 1) * 1.08,
  );
  expect(on.club.startingPitcher.pitchingProfile?.pitchPace).toBeCloseTo(1.08);
  expect(JSON.stringify(team)).toBe(original);
  const off = freezeClubAnalysis(db, team, input, 1, { modifiers: true, quirks: false });
  expect(off.club.startingPitcher.pitchingProfile?.pitchPace).toBeUndefined();
  expect(on.analysis.subjects.injured).toEqual(input.subjects.injured);
  const result: GameResult = {
    ...box,
    plays: [],
    away: { ...box.away, innings: [0], pitching: { ...box.away.pitching, pitches: 10, outs: 3 } },
    home: { ...box.home, innings: [0], pitching: { ...box.home.pitching, pitches: 10, outs: 3 } },
  };
  const frozen = {
    fixture: { ...exhibitionFixture, away: on.club },
    pitchers: exhibitionPitching,
    tuning: standardV7,
    engine: 7 as const,
    analysis: {
      away: on.analysis,
      home: { ...input, clubId: exhibitionFixture.home.id, subjects: {} },
    },
  };
  const review = JSON.parse(String(postgameReviewWrites('test', frozen, result)[0].values[3]));
  expect(review.subjects.injured).toEqual({
    modifiers: [{ kind: 'cold', magnitude: 0.1, remainingInnings: 26 }],
    cooldown: 29,
    appearances: 7,
  });
});

it('does not charge pitcher workload injury again after per-pitch fatigue risk, while retaining field-start exposure', async () => {
  const { randomFor } = await import('#helpers/generation/selection');
  const pitcher = exhibitionFixture.away.startingPitcher,
    fielder = exhibitionFixture.away.lineup[0];
  let seed = 0;
  while (
    seed < 100000 &&
    (randomFor(seed, `${pitcher.id}/workload-injury-v1`)() >= 0.025 ||
      randomFor(seed, `${fielder.id}/workload-injury-v1`)() >= 0.025)
  )
    seed++;
  expect(seed).toBeLessThan(100000);
  const input = {
    seasonId: 'test',
    clubId: exhibitionFixture.away.id,
    subjects: {},
    samples: {},
    starts: { [fielder.id]: 5 },
    recommendations: [],
    pepTalkCooldown: 0,
  };
  const outcome: GameResult = {
    ...box,
    plays: [],
    away: {
      ...box.away,
      pitching: { ...box.away.pitching, pitches: 200 },
      pitchingAppearances: [
        {
          ...box.away.pitching,
          playerId: pitcher.id,
          started: true,
          pitches: 200,
          details: { strikes: 0, battersFaced: 1, homeRunsAllowed: 0, groundOuts: 0, airOuts: 0 },
        },
      ],
    },
  };
  const frozen: FrozenGame = {
    fixture: {
      ...exhibitionFixture,
      seed,
      differentiation: { modifiers: true, quirks: false },
      differentiationPolicy: {
        ...differentiationPolicy,
        workloadPitchThreshold: 1,
        workloadStartThreshold: 1,
        workloadInjuryChance: 1,
      },
    },
    pitchers: exhibitionPitching,
    tuning: standardV7,
    engine: 7,
    scorerVersion: 3,
    analysis: { away: input, home: { ...input, clubId: exhibitionFixture.home.id, starts: {} } },
  };
  const injuries = (value: FrozenGame) =>
    (
      JSON.parse(String(postgameReviewWrites('test', value, outcome)[0].values[3])) as {
        injuries: { playerId: string }[];
      }
    ).injuries.map((injury) => injury.playerId);
  expect(injuries(frozen)).toEqual(expect.arrayContaining([pitcher.id, fielder.id]));
  const enabled: FrozenGame = {
    ...frozen,
    tuning: {
      ...standardV7,
      staff: {
        ...standardV7.staff,
        fatigueConsequences: {
          version: 1,
          injuryChance: 0,
          maximumInjuryChance: 0,
          overloadSpan: 1,
          workhorseReduction: 0,
        },
      },
    },
  };
  expect(injuries(enabled)).not.toContain(pitcher.id);
  expect(injuries(enabled)).toContain(fielder.id);
});

it('freezes Doldrums separately for each player and clears it after the game', () => {
  using db = openLeagueDatabase();
  const base = exhibitionFixture.away;
  const diligent = {
    ...base.lineup[0],
    traits: { composure: -1 },
    quirks: [{ key: 'diligence' as const, strength: 1 }],
  };
  const other = { ...base.lineup[1], traits: { composure: -1 }, quirks: [] };
  const team = {
    ...base,
    classification: 'moon' as const,
    lineup: [diligent, other, ...base.lineup.slice(2)],
  };
  const input = {
    seasonId: 'test',
    clubId: team.id,
    subjects: {
      team: {
        modifiers: [{ kind: 'doldrums' as const, magnitude: 0.15, remainingInnings: 27 }],
        cooldown: 0,
        appearances: 0,
      },
    },
    starts: {},
    samples: {},
    recommendations: [],
    pepTalkCooldown: 0,
  };
  const frozen = freezeClubAnalysis(
    db,
    team,
    input,
    1,
    { modifiers: true, quirks: true },
    undefined,
    undefined,
    newQuirkTuning,
    doldrumsTuning,
  );
  expect(frozen.analysis.subjects[diligent.id].modifiers).toEqual([]);
  expect(frozen.analysis.subjects[other.id].modifiers).toContainEqual(
    expect.objectContaining({ kind: 'indifferent', remainingInnings: 9 }),
  );
  expect(frozen.club.lineup[1].modifiers).toEqual(frozen.analysis.subjects[other.id].modifiers);
  const disabled = freezeClubAnalysis(
    db,
    team,
    input,
    1,
    { modifiers: false, quirks: true },
    undefined,
    undefined,
    newQuirkTuning,
    doldrumsTuning,
  );
  expect(disabled.analysis.subjects[other.id].modifiers).toEqual([]);
  const game = {
    fixture: {
      ...exhibitionFixture,
      away: frozen.club,
      differentiation: { modifiers: true, quirks: true },
    },
    pitchers: exhibitionPitching,
    tuning: standardV24,
    engine: 9 as const,
    analysis: { away: frozen.analysis, home: { ...input, subjects: {} } },
  } as FrozenGame;
  const result: GameResult = {
    ...box,
    plays: [],
    away: { ...box.away, innings: [0], pitching: { ...box.away.pitching, pitches: 10, outs: 3 } },
    home: { ...box.home, innings: [0], pitching: { ...box.home.pitching, pitches: 10, outs: 3 } },
  };
  const review = JSON.parse(String(postgameReviewWrites('game', game, result)[0].values[3]));
  expect(
    review.subjects[other.id].modifiers.some((m: { kind: string }) => m.kind === 'indifferent'),
  ).toBe(false);
});
