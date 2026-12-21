import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it } from 'vitest';
import type { ExhibitionUpdate } from '#models/exhibition';
import type { DivisionStandings, PlayerSeasonStats } from '#models/league/league-stats';
import { buildApp } from '#server/app';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import {
  saveLeaguePlaybackSettings,
  savePlaybackSettings,
} from '#server/application/management/playback-settings';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { simulateGame } from '#simulation/game';
import { readClock } from '#server/baseball/league/clock-repository';
import { readStoredGame } from '#server/baseball/league/history/game-checkpoints';
import { initializeLeague } from '#server/baseball/league/repository';
import { placeOnInjuredList, readInjuredList } from '#server/baseball/league/workload/injured-list';
import { createLeaguePlayback } from './league-playback.ts';

it('paces each league independently and uses the global default for an unset override', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-league-pace-'));
  using database = openLeagueDatabase(directory);
  initializeLeague(database, { seed: 81, preset: 'short' });
  initializeLeague(database, { seed: 81, preset: 'short', league: 'coastal' });
  saveLeaguePlaybackSettings(database, 'continental', {
    revision: 0,
    leaguePitchMs: 1000,
    roundPauseMs: null,
  });
  let time = Date.UTC(2026, 11, 7);
  const app = buildApp({
    dataDirectory: directory,
    leaguePacing: {
      pitchMs: 10_000,
      slatePauseMs: 30_000,
      now: () => time,
      wait: (_, signal) => sleep(5, undefined, { signal }),
    },
  });
  const cursor = (league: string) =>
    readStoredGame(database, `${league}-1-regular-1-1`)?.cursor ?? 0;
  try {
    await app.ready();
    await expect
      .poll(() => readStoredGame(database, 'continental-1-regular-1-1')?.stage)
      .toBe('warming');
    expect(cursor('continental')).toBe(0);
    const warming = (
      await app.inject('/api/league/games/continental-1-regular-1-1')
    ).json<ExhibitionUpdate>();
    expect(warming.fieldResumeInMs).toBe(10000);
    time += 9000;
    const preparing = (
      await app.inject('/api/league/games/continental-1-regular-1-1')
    ).json<ExhibitionUpdate>();
    expect(preparing.snapshot.lifecycle).toBe('warming');
    expect(preparing.fieldResumeInMs).toBe(1000);
    expect(cursor('continental')).toBe(0);
    time += 1000;
    await expect.poll(() => [cursor('continental'), cursor('coastal')]).toEqual([1, 1]);
    time += 5000;
    await expect.poll(() => cursor('continental')).toBe(2);
    expect(cursor('coastal')).toBe(1);
    time += 40_000;
    await expect.poll(() => cursor('coastal')).toBe(2);
  } finally {
    await app.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('holds new constant-play games until the configured rest window ends', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-league-rest-'));
  using database = openLeagueDatabase(directory);
  initializeLeague(database, { seed: 85, preset: 'short', mode: 'constant' });
  savePlaybackSettings(database, {
    leaguePitchMs: 1000,
    roundPauseMs: 1000,
    exhibitionPitchMs: 1000,
    warmupMs: 5000,
    wrapupMs: 2000,
    restStart: '00:00',
    restEnd: '06:00',
    revision: 0,
  });
  saveLeaguePlaybackSettings(database, 'continental', {
    revision: 0,
    leaguePitchMs: null,
    roundPauseMs: null,
    restOverride: true,
    restStart: '01:00',
    restEnd: '04:00',
  });
  database.prepare('UPDATE scheduled_games SET scheduled_at=0 WHERE slate=1').run();
  let time = Date.UTC(2026, 11, 14, 2);
  const app = buildApp({
    dataDirectory: directory,
    leaguePacing: {
      pitchMs: 1000,
      slatePauseMs: 1000,
      now: () => time,
      wait: (_, signal) => sleep(5, undefined, { signal }),
    },
  });
  try {
    await app.ready();
    await sleep(50);
    expect(readStoredGame(database, 'continental-1-regular-1-1')).toBeUndefined();
    time = Date.UTC(2026, 11, 14, 4);
    await expect
      .poll(() => readStoredGame(database, 'continental-1-regular-1-1'), { timeout: 2500 })
      .toBeDefined();
  } finally {
    await app.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

// TODO: The clock reaches slate 2, but the current-schedule view still reports slate 1 as final.
it.skip('keeps reads responsive under write contention and resumes a short season from its committed pitch', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-runner-'));
  const database = openLeagueDatabase(directory);
  const { seed } = initializeLeague(database, { seed: 81, preset: 'short' });
  const firstId = 'continental-1-regular-1-1';
  const secondId = 'continental-1-regular-2-1';
  const seasonId = 'continental-1';
  let time = Date.now();
  let app = buildApp({
    dataDirectory: directory,
    leaguePacing: {
      pitchMs: 20,
      slatePauseMs: 650,
      now: () => time,
      wait: async (ms, signal) => {
        time += Math.ceil(ms);
        await sleep(2, undefined, { signal });
      },
    },
  });
  try {
    database.exec('BEGIN IMMEDIATE');
    await sleep(80);
    expect((await app.inject('/api/health')).statusCode).toBe(200);
    expect((await app.inject('/api/league')).statusCode).toBe(200);
    expect(readStoredGame(database, firstId)).toBeUndefined();
    database.exec('ROLLBACK');

    await expect
      .poll(() => readStoredGame(database, firstId)?.cursor ?? 0, { timeout: 2500 })
      .toBeGreaterThan(1);
    const liveStandings = (await app.inject('/api/league/standings')).json<DivisionStandings[]>();
    expect(
      liveStandings
        .flatMap(({ clubs }) => clubs)
        .every(({ wins, losses }) => wins === 0 && losses === 0),
    ).toBe(true);
    await app.close();
    const checkpoint = readStoredGame(database, firstId)!;
    const frozen = JSON.parse(checkpoint.inputs) as FrozenGame;
    const clubId = frozen.fixture.away.id;
    const catcher = frozen.fixture.away.lineup.find(({ position }) => position === 'C')!;
    placeOnInjuredList(database, catcher.id, 1);
    expect(readInjuredList(database, clubId)).toEqual([
      expect.objectContaining({ id: catcher.id, gamesRemaining: 1 }),
    ]);
    expect(readStoredGame(database, firstId)?.inputs).toBe(checkpoint.inputs);
    const clubGameAt = database.prepare(
      `SELECT id FROM scheduled_games WHERE season_id=? AND slate=? AND (away_team_id=? OR home_team_id=?)`,
    );
    expect(seed).toBe(81);
    database
      .prepare(
        `UPDATE league_game_runs
      SET snapshot = json_remove(snapshot, '$.boxScore.away.details', '$.boxScore.home.details') WHERE game_id = ?`,
      )
      .run(firstId);

    app = buildApp({ dataDirectory: directory, leaguePacing: { pitchMs: 0, slatePauseMs: 650 } });
    await app.ready();
    await expect.poll(() => readClock(database, seasonId)?.slate, { timeout: 3500 }).toBe(2);
    const pending = readClock(database, seasonId)!;
    expect(pending.resumeAt).toBeGreaterThan(Date.now());
    expect(readStoredGame(database, secondId)).toBeUndefined();
    const between = (await app.inject('/api/league/schedule?slate=2')).json();
    expect(between.status).toBe('break');
    expect((await app.inject('/api/league/schedule?view=past')).json()).toMatchObject({
      view: 'past',
      slates: [{ number: 1, status: 'final' }],
    });
    expect((await app.inject('/api/league/schedule?view=current')).json()).toMatchObject({
      view: 'current',
      slates: [{ number: 2, status: 'break' }],
    });

    const finished = (
      await app.inject(`/api/league/games/${firstId}?after=${checkpoint.cursor}`)
    ).json<ExhibitionUpdate>();
    expect(finished.cursor).toBeGreaterThan(checkpoint.cursor);
    expect(finished.snapshot).toMatchObject({
      status: 'final',
      result: simulateGame(frozen.fixture, frozen.pitchers, frozen.tuning, frozen.engine),
    });
    const persisted = readStoredGame(database, firstId)!;
    expect(persisted.inputs).toBe(checkpoint.inputs);
    if (finished.snapshot?.status !== 'final') throw new Error('Expected a final game.');
    const firstBatter = finished.snapshot.result.away.batting[0];
    expect(finished.snapshot.seasonBox?.[firstBatter.playerId]?.batting?.atBats).toBe(
      firstBatter.atBats,
    );
    expect(finished.snapshot.pitchingDecisions?.winningPitcherId).toBeTruthy();
    const replay = createLeaguePlayback(frozen);
    while (replay.snapshot().status === 'playing') replay.advance();
    const tracked = replay.notablePlays()!;
    const savedNotables = () =>
      database
        .prepare(
          `SELECT kind,side,team_id AS teamId,sequence,inning,player_id AS playerId,pitcher_ids AS pitcherIds
      FROM notable_plays WHERE game_id=? ORDER BY sequence,kind,side`,
        )
        .all(firstId)
        .map((row) => ({
          ...row,
          ...(row.playerId === null && { playerId: undefined }),
          pitcherIds: row.pitcherIds ? JSON.parse(String(row.pitcherIds)) : undefined,
        }));
    const expectedNotables = tracked.plays
      .map((play) => ({ ...play, playerId: play.playerId, pitcherIds: play.pitcherIds }))
      .sort(
        (a, b) =>
          a.sequence - b.sequence || a.kind.localeCompare(b.kind) || a.side.localeCompare(b.side),
      );
    expect(savedNotables()).toEqual(expectedNotables);
    expect(
      database
        .prepare(
          'SELECT status,fielders_complete AS fieldersComplete FROM notable_game_tracking WHERE game_id=?',
        )
        .get(firstId),
    ).toEqual({ status: 'complete', fieldersComplete: 1 });
    // The already started game does not serve any of the stint.
    expect(readInjuredList(database, clubId)[0]?.gamesRemaining).toBe(1);

    await expect.poll(() => readClock(database, seasonId)?.slate, { timeout: 10_000 }).toBe(7);
    for (const [slate, eligible] of [
      [2, false],
      [3, true],
    ] as const) {
      const id = String(clubGameAt.get(seasonId, slate, clubId, clubId)?.id);
      const inputs = JSON.parse(readStoredGame(database, id)!.inputs) as FrozenGame;
      const club = inputs.fixture.away.id === clubId ? inputs.fixture.away : inputs.fixture.home;
      expect(club.lineup.some(({ id }) => id === catcher.id)).toBe(eligible);
    }
    expect(readInjuredList(database, clubId)).toEqual([]);
    expect(database.prepare('SELECT count(*) AS count FROM league_game_results').get()?.count).toBe(
      30,
    );
    expect(
      database.prepare('SELECT sum(detail_retained) AS count FROM league_game_results').get()
        ?.count,
    ).toBe(25);
    expect(
      database.prepare('SELECT count(*) AS count FROM notable_game_tracking').get()?.count,
    ).toBe(30);
    expect(savedNotables()).toEqual(expectedNotables);
    expect((await app.inject('/api/league/schedule?view=current&slate=3')).json()).toMatchObject({
      view: 'past',
      number: 2,
      slates: [{ number: 3 }, { number: 2 }, { number: 1 }],
    });
    expect(
      database
        .prepare(
          `
      SELECT count(*) AS count FROM league_game_runs AS r JOIN league_game_results f ON f.game_id = r.game_id
      WHERE f.detail_retained = 1 AND r.cursor <>
        (SELECT count(*) FROM league_game_events AS e WHERE e.game_id = r.game_id)
    `,
        )
        .get()?.count,
    ).toBe(0);

    const readStandings = async () =>
      (await app.inject('/api/league/standings')).json<DivisionStandings[]>();
    await expect
      .poll(
        async () =>
          (await readStandings())
            .flatMap(({ clubs }) => clubs)
            .filter(({ playoffSeed }) => playoffSeed).length,
      )
      .toBe(4);
    const standings = await readStandings();
    const players = (await app.inject('/api/league/leaders')).json<PlayerSeasonStats[]>();
    expectSeasonTotals(standings, players, database);

    await app.close();
    app = buildApp({ dataDirectory: directory });
    const archived = (
      await app.inject(`/api/league/games/${firstId}?after=0`)
    ).json<ExhibitionUpdate>();
    const expected = simulateGame(frozen.fixture, frozen.pitchers, frozen.tuning, frozen.engine);
    if (archived.snapshot?.status !== 'final') throw new Error('Expected a final archived game.');
    const historicalBatter = archived.snapshot.result.away.batting[0];
    expect(archived.snapshot.seasonBox?.[historicalBatter.playerId]?.batting?.atBats).toBe(
      historicalBatter.atBats,
    );
    expect(archived.snapshot.pitchingDecisions).toEqual(finished.snapshot.pitchingDecisions);
    expect(
      (await app.inject('/api/league/schedule?slate=1')).json().games[0].pitcherDecisions,
    ).toMatchObject({
      winner: expect.any(String),
      loser: expect.any(String),
    });
    expect(archived).toMatchObject({
      historyAvailable: false,
      events: [],
      snapshot: {
        status: 'final',
        latest: null,
        lastBallInPlay: null,
        atBat: { pitches: [] },
        result: { away: expected.away, home: expected.home, plays: [] },
      },
    });
    expect(
      archived.snapshot.status === 'final' && archived.snapshot.result.runnerPlays,
    ).toBeUndefined();
    expect((await app.inject('/api/league/standings')).json()).toEqual(standings);
    expect((await app.inject('/api/league/leaders')).json()).toEqual(players);

    const retained = (
      await app.inject(`/api/league/games/${secondId}?after=0`)
    ).json<ExhibitionUpdate>();
    expect(retained.historyAvailable).toBe(true);
    expect(retained.events).toHaveLength(40);

    database.prepare("UPDATE scheduled_games SET phase = 'postseason' WHERE id = ?").run(secondId);
    expectSeasonTotals(
      (await app.inject('/api/league/standings')).json(),
      (await app.inject('/api/league/leaders')).json(),
      database,
    );
  } finally {
    if (database.isTransaction) database.exec('ROLLBACK');
    await app.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

function expectSeasonTotals(
  standings: DivisionStandings[],
  players: PlayerSeasonStats[],
  database: ReturnType<typeof openLeagueDatabase>,
) {
  const clubs = standings.flatMap(({ clubs }) => clubs);
  const inputs = database
    .prepare(
      `SELECT run.inputs FROM league_game_runs run JOIN scheduled_games g ON g.id = run.game_id
    WHERE g.phase = 'regular'`,
    )
    .all();
  const games = inputs.map(({ inputs }) => {
    const frozen = JSON.parse(String(inputs)) as FrozenGame;
    return {
      fixture: frozen.fixture,
      result: simulateGame(frozen.fixture, frozen.pitchers, frozen.tuning, frozen.engine),
    };
  });
  for (const club of clubs) {
    const scores = games.flatMap(({ fixture, result }) =>
      (['away', 'home'] as const)
        .filter((side) => fixture[side].id === club.team.id)
        .map((side) => [result[side].runs, result[side === 'home' ? 'away' : 'home'].runs]),
    );
    expect(club).toMatchObject({
      wins: scores.filter(([scored, allowed]) => scored > allowed).length,
      losses: scores.filter(([scored, allowed]) => scored < allowed).length,
      runsFor: scores.reduce((total, [scored]) => total + scored, 0),
      runsAgainst: scores.reduce((total, [, allowed]) => total + allowed, 0),
    });
  }
  for (const player of players) {
    if (player.batting) {
      const plays = games.flatMap(({ result }) =>
        result.plays.filter(({ batterId }) => batterId === player.id),
      );
      const types: string[] = ['single', 'double', 'triple', 'homeRun'];
      const hits = plays.filter(({ outcome }) => types.includes(outcome));
      expect(player.batting).toMatchObject({
        hits: hits.length,
        homeRuns: hits.filter(({ outcome }) => outcome === 'homeRun').length,
        totalBases: hits.reduce((total, { outcome }) => total + types.indexOf(outcome) + 1, 0),
      });
    }
    if (player.pitching) {
      const appearances = games.flatMap(({ result }) =>
        (['away', 'home'] as const).flatMap(
          (side) =>
            result[side].pitchingAppearances?.filter(({ playerId }) => playerId === player.id) ??
            [],
        ),
      );
      expect(player.pitching).toMatchObject({
        starts: appearances.filter(({ started }) => started).length,
        outs: appearances.reduce((total, { outs }) => total + outs, 0),
      });
    }
  }
}
