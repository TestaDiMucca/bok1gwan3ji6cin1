import type { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import {
  battingAverage,
  earnedRunAverage,
  sluggingPercentage,
} from '#helpers/statistics/stat-rates';
import type { GameBoxScore, TeamBoxScore } from '#models/game-result';
import type { GamePhase } from '#models/league/league';
import { inTransaction } from '#server/storage/database';
import { rollupGame } from '#server/statistics/summaries/rollup';
import { openLeagueDatabase } from '#server/storage/database';
import { readPlayerCareer } from './career-repository.ts';
import { readPlayerGameLog } from './game-log.ts';
import { initializeLeague } from '#server/league/repository';

const pitching = { outs: 3, hits: 1, runs: 1, walks: 0, strikeouts: 1, pitches: 12 };
const empty: TeamBoxScore = {
  innings: [0],
  runs: 0,
  hits: 0,
  errors: 0,
  fairContacts: 0,
  groundBalls: 0,
  batting: [],
  pitching,
  pitchingAppearances: [],
};

it('uses frozen teams and final box credits across seasons and phases, including archived shared games', () => {
  using database = openLeagueDatabase();
  initializeLeague(database, { seed: 81, preset: 'short' });
  initializeLeague(database, { league: 'coastal', seed: 92, preset: 'short' });
  database.exec(`
    INSERT INTO seasons (id, league_id, number, seed, preset, rules, tuning_profile)
      SELECT 'continental-2', league_id, 2, seed, preset, rules, tuning_profile FROM seasons WHERE id='continental-1';
    UPDATE teams SET name='Current Club Name' WHERE id='north-1';
  `);
  const id = String(
    database
      .prepare(
        "SELECT id FROM club_roster WHERE team_id='north-1' AND role='batter' ORDER BY slot LIMIT 1",
      )
      .get()?.id,
  );
  const hometown = database.prepare('SELECT id,name FROM world_cities ORDER BY id LIMIT 1').get()!;
  database.prepare(`UPDATE players SET player=json_patch(player, json(?)) WHERE id=?`).run(
    JSON.stringify({
      nickname: 'Ace',
      hometown: hometown.id,
      age: 28,
      height: 185,
      weight: 90,
      interests: ['chess'],
      bats: 'switch',
      throws: 'right',
    }),
    id,
  );
  const starter = String(
    database
      .prepare(
        "SELECT id FROM club_roster WHERE team_id='north-1' AND role='pitcher' ORDER BY slot LIMIT 1",
      )
      .get()?.id,
  );
  const hitter = (atBats: number, hits: number) => ({
    playerId: id,
    atBats,
    hits,
    runs: hits,
    runsBattedIn: hits,
    walks: 0,
    strikeouts: 0,
  });
  const saved: TeamBoxScore = {
    ...empty,
    batting: [hitter(4, 1)],
    pitchingAppearances: [
      {
        ...pitching,
        playerId: id,
        started: false,
        details: {
          strikes: 8,
          battersFaced: 3,
          homeRunsAllowed: 0,
          groundOuts: 2,
          airOuts: 0,
          earnedRuns: 0,
          hitBatters: 1,
        },
      },
    ],
    fielding: [
      {
        playerId: id,
        position: 'C',
        games: 1,
        starts: 1,
        outs: 12,
        putouts: 2,
        assists: 1,
        errors: 1,
        doublePlays: 0,
      },
      {
        playerId: id,
        position: 'LF',
        games: 1,
        starts: 0,
        outs: 15,
        putouts: 3,
        assists: 1,
        errors: 0,
        doublePlays: 1,
      },
    ],
    details: {
      batting: {
        [id]: {
          doubles: 0,
          triples: 0,
          homeRuns: 1,
          totalBases: 4,
          plateAppearances: 4,
          hitByPitch: 0,
          sacrificeFlies: 0,
        },
      },
      pitching: {},
    },
  };
  const club = {
    id: 'north-1',
    name: 'Frozen Club',
    abbreviation: 'FC',
    location: 'Old town',
    lineup: [{ id, name: 'Recorded Player', position: 'C' }],
    startingPitcher: { id: starter, name: 'Starter', throws: 'right' },
  };

  persist(
    database,
    'legacy',
    'continental-1',
    'regular',
    {
      home: { ...empty, batting: [hitter(2, 2)], pitchingAppearances: undefined },
      away: { ...empty, batting: [{ ...hitter(4, 1), playerId: 'opponent' }] },
    },
    { home: club },
    { engine: 2, homeRuns: { opponent: 1 } },
  );
  persist(
    database,
    'shared',
    'coastal-1',
    'regular',
    { away: saved, home: empty },
    { away: club },
    { shared: true, homeRuns: { [id]: 1 } },
  );
  persist(
    database,
    'playoff',
    'continental-2',
    'postseason',
    { home: { ...saved, batting: [hitter(4, 4)] }, away: empty },
    { home: club },
  );
  persist(
    database,
    'pre-regulation-forfeit',
    'continental-2',
    'regular',
    { home: { ...saved, batting: [hitter(99, 99)] }, away: empty },
    { home: club },
    { countsStats: false },
  );

  const career = readPlayerCareer(database, id)!;
  expect(career).not.toHaveProperty('battingProfile');
  expect(career.biography).toMatchObject({
    nickname: 'Ace',
    hometown: hometown.name,
    age: 28,
    height: 185,
    weight: 90,
    interests: ['Chess'],
    bats: 'switch',
    throws: 'right',
  });
  const old = career.seasons.find(({ seasonId }) => seasonId === 'continental-1')!;
  const modern = career.seasons.find(
    ({ seasonId, phase }) => seasonId === 'continental-2' && phase === 'regular',
  )!;
  expect(career.team.name).toBe('Current Club Name');
  expect(career.leagueName).toBe('Continental Baseball League');
  expect(old.fieldingAvailability).toBe('unavailable');
  expect(old.fielding).toEqual([]);
  expect(old.batting).toMatchObject({ hits: 2, doubles: null, triples: null, totalBases: null });
  expect(modern.team).toMatchObject({
    id: 'north-1',
    name: 'Frozen Club',
    leagueId: 'continental',
  });
  expect(modern.fieldingAvailability).toBe('recorded');
  expect(
    modern.fielding.map(({ position, games, starts, outs }) => [position, games, starts, outs]),
  ).toEqual([
    ['C', 1, 1, 12],
    ['LF', 1, 0, 15],
  ]);
  expect(modern.pitching).toMatchObject({
    starts: 0,
    appearances: 1,
    outs: 3,
    earnedRuns: 0,
    homeRunsAllowed: 0,
    battersFaced: 3,
    strikes: 8,
    groundOuts: 2,
    airOuts: 0,
  });
  expect(modern.batting).toMatchObject({ doubles: 0, triples: 0, totalBases: 4 });
  expect(sluggingPercentage(modern.batting!.totalBases, modern.batting!.atBats)).toBe(1);
  expect(readPlayerGameLog(database, id, 'continental', 2, 'regular')?.hitting).toMatchObject([
    {
      day: expect.any(Number),
      team: { id: 'north-1', abbreviation: 'FC' },
      line: { hits: 1 },
    },
  ]);
  expect(readPlayerGameLog(database, id, 'continental', 2, 'postseason')?.hitting).toMatchObject([
    { line: { hits: 4 } },
  ]);
  const { regular, postseason } = career.totals;
  expect(regular.batting).toMatchObject({
    games: 2,
    atBats: 6,
    hits: 3,
    homeRuns: 1,
    totalBases: null,
  });
  expect(battingAverage(regular.batting!)).toBe(0.5);
  expect(sluggingPercentage(regular.batting!.totalBases, regular.batting!.atBats)).toBeNull();
  expect(regular.fieldingAvailability).toBe('partial');
  expect(regular.fielding).toEqual(modern.fielding);
  expect(postseason.batting).toMatchObject({ games: 1, hits: 4 });
  expect(readPlayerCareer(database, id, 'coastal')).toBeUndefined();
  expect(readPlayerCareer(database, starter)?.totals.regular.pitching).toMatchObject({
    appearances: 1,
    starts: 1,
    homeRunsAllowed: 1,
    earnedRuns: 1,
    strikes: null,
    battersFaced: null,
  });

  database.prepare('DELETE FROM player_memberships WHERE player_id=?').run(id);
  expect(readPlayerCareer(database, id)).toMatchObject({
    name: career.name,
    team: { id: 'north-1', name: 'Frozen Club' },
  });
  database
    .prepare(
      "DELETE FROM stats_player_totals WHERE player_id=? AND season_id='continental-2' AND phase='postseason'",
    )
    .run(id);
  const partiallyBackfilled = readPlayerCareer(database, id)!;
  expect(partiallyBackfilled.totals.postseason.batting).toBeNull();
  expect(partiallyBackfilled.seasons.some((season) => season.phase === 'postseason')).toBe(false);
  expect(partiallyBackfilled.totals.regular.batting?.hits).toBe(3);
});

it('returns per-game lines with season-to-date rates and honors the selected phase', () => {
  using database = openLeagueDatabase();
  initializeLeague(database, { seed: 82, preset: 'short' });
  const hitter = 'north-1-b1';
  const pitcher = 'north-1-p1';
  const club = {
    id: 'north-1',
    name: 'Frozen Club',
    abbreviation: 'FC',
    lineup: [],
    startingPitcher: { id: pitcher, name: 'Starter', throws: 'right' as const },
  };
  const box = (atBats: number, hits: number, outs: number, earnedRuns: number): GameBoxScore => ({
    away: empty,
    home: {
      ...empty,
      batting: [
        {
          playerId: hitter,
          atBats,
          hits,
          runs: hits,
          runsBattedIn: hits,
          walks: 0,
          strikeouts: 0,
        },
      ],
      pitchingAppearances: [
        {
          playerId: pitcher,
          started: true,
          outs,
          hits: 1,
          runs: earnedRuns,
          walks: 0,
          strikeouts: 1,
          pitches: 12,
          details: {
            strikes: 8,
            battersFaced: 3,
            homeRunsAllowed: 0,
            groundOuts: 2,
            airOuts: 0,
            earnedRuns,
            hitBatters: 0,
            wildPitches: 0,
            balks: 0,
            pickoffs: 0,
          },
        },
      ],
      details: {
        scoringVersion: 5,
        batting: {
          [hitter]: {
            doubles: 0,
            triples: 0,
            homeRuns: 0,
            totalBases: hits,
            plateAppearances: atBats,
            hitByPitch: 0,
            sacrificeFlies: 0,
            sacrificeBunts: 0,
            groundedIntoDoublePlay: 0,
            stolenBases: 0,
            caughtStealing: 0,
          },
        },
        pitching: {},
      },
    },
  });
  persist(database, 'game-log-1', 'continental-1', 'regular', box(4, 1, 3, 1), {
    home: club,
  });
  persist(database, 'game-log-2', 'continental-1', 'regular', box(5, 2, 6, 0), {
    home: club,
  });
  const scheduledAt = Date.parse('2026-04-02T02:30:00Z');
  database
    .prepare(
      `UPDATE scheduled_games SET scheduled_at=?,home_time_zone='America/Los_Angeles' WHERE id='game-log-1'`,
    )
    .run(scheduledAt);

  const log = readPlayerGameLog(database, hitter, 'continental', 1, 'regular')!;
  expect(log.hitting).toHaveLength(2);
  expect(log.hitting[0]).toMatchObject({
    scheduledAt,
    homeTimeZone: 'America/Los_Angeles',
  });
  expect(log.hitting[1]?.line).toMatchObject({ atBats: 5, hits: 2 });
  expect(battingAverage(log.hitting[1]!.seasonToDate)).toBeCloseTo(1 / 3);

  const pitcherLog = readPlayerGameLog(database, pitcher, 'continental', 1, 'regular')!;
  expect(pitcherLog.pitching).toHaveLength(2);
  expect(pitcherLog.pitching[1]?.line).toMatchObject({ outs: 6, earnedRuns: 0 });
  expect(earnedRunAverage(pitcherLog.pitching[1]!.seasonToDate)).toBe(3);
});

function persist(
  database: DatabaseSync,
  id: string,
  season: string,
  phase: GamePhase,
  box: GameBoxScore,
  fixture: object,
  options: {
    engine?: number;
    shared?: boolean;
    countsStats?: boolean;
    homeRuns?: Record<string, number>;
  } = {},
) {
  const { engine = 7, shared, countsStats = true, homeRuns = {} } = options;
  const slate =
    Number(database.prepare('SELECT count(*) AS total FROM scheduled_games').get()?.total) + 1;
  const home = shared
    ? database.prepare("SELECT id FROM teams WHERE id LIKE 'coastal-%' ORDER BY id LIMIT 1").get()
        ?.id
    : 'north-1';
  database
    .prepare(
      `INSERT INTO scheduled_games (id,season_id,slate,slot,away_team_id,home_team_id,phase,away_season_id,away_slot)
    VALUES (?,?,?,1,?,?,?,?,?)`,
    )
    .run(
      id,
      season,
      slate,
      shared ? 'north-1' : 'north-2',
      home!,
      phase,
      shared ? 'continental-2' : null,
      shared ? 1 : null,
    );
  database
    .prepare(
      `INSERT INTO league_game_runs (game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES (?,?,'{}',0,'final',9,'away',0,1,0,1,0,0)`,
    )
    .run(
      id,
      JSON.stringify({
        engine,
        fixture: {
          home: {
            id: String(home),
            name: 'Home',
            abbreviation: 'HOM',
            lineup: [],
            startingPitcher: { id: 'placeholder-home', name: 'Home pitcher', throws: 'right' },
          },
          away: {
            id: shared ? 'north-1' : 'north-2',
            name: 'Away',
            abbreviation: 'AWY',
            lineup: [],
            startingPitcher: { id: 'placeholder-away', name: 'Away pitcher', throws: 'right' },
          },
          ...fixture,
        },
      }),
    );
  database
    .prepare(
      `INSERT INTO league_game_results (game_id,completed_at,box_score,home_runs_by_batter,detail_retained,counts_stats)
    VALUES (?,?,?,?,0,?)`,
    )
    .run(id, slate, JSON.stringify(box), JSON.stringify(homeRuns), Number(countsStats));
  if (
    Object.values(fixture).some((club) =>
      Boolean((club as { startingPitcher?: unknown }).startingPitcher),
    )
  )
    inTransaction(database, () => rollupGame(database, id));
}

it('reports current injured-list status on a player profile and removes it after recovery', async () => {
  const { placeOnInjuredList } = await import('#server/league/workload/injured-list');
  using database = openLeagueDatabase();
  initializeLeague(database, { seed: 81, preset: 'short' });
  const id = 'north-1-b1';
  expect(readPlayerCareer(database, id)?.onInjuredList).toBe(false);
  placeOnInjuredList(database, id, 3);
  expect(readPlayerCareer(database, id)?.onInjuredList).toBe(true);
  for (let game = 0; game < 3; game++)
    persist(
      database,
      `injury-${game}`,
      'continental-1',
      'regular',
      { home: empty, away: empty },
      { home: { id: 'north-1' } },
    );
  expect(readPlayerCareer(database, id)?.onInjuredList).toBe(false);
});
