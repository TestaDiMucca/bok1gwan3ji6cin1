import { standardV7 } from '#data/simulation/profiles/standard-v7';
import { openLeagueDatabase } from '#server/storage/database';
import { freezeClubAnalysis } from './pregame.ts';
import { expect, it } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import type { GameResult, TeamBoxScore } from '#models/game-result';
import { performanceSamples, teamPerformanceSample } from './recent-performance.ts';
import { clubAppearances, playedInnings, postgameReviewWrites } from './postgame.ts';

const box = createScorecard(exhibitionFixture, 3).boxScore();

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
