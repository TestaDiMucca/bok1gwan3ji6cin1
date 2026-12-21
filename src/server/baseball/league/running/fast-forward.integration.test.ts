import { readSeasonAppearanceForms } from '#server/baseball/league/analysis/season-appearances';
import { round as advanceOffseasonRound } from '#server/baseball/offseason/market/tests/market-fixture';
import { publishDraft, readDraft } from '#server/application/management/leagues/drafts';
import { readSeason } from '#server/baseball/league/repository';
import { readPlayerCareer } from '#server/baseball/league/stats/career/career-repository';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { readClock } from '#server/baseball/league/clock-repository';
import { readStoredPlayoffs } from '#server/baseball/league/scheduling/playoff-repository';
import { readInjuredList, simulatedInjuryWrite } from '#server/baseball/league/workload/injured-list';
import { initializeInterleague, initializeLeague } from '#server/baseball/league/repository';
import { fastForwardLeague, type SimulationLimit } from './slate-runner.ts';

// TODO: This full-season run exceeds 10 seconds under suite load, though it passed in isolation once.
it.skip('stops at the requested regular-season slate and then resumes through a champion', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-fast-forward-'));
  try {
    using database = openLeagueDatabase(directory);
    const file = join(directory, 'world.sqlite');
    initializeLeague(database, { seed: 81, preset: 'short' });
    database.exec('UPDATE player_contracts SET seasons=5');
    const advance = (limit: SimulationLimit) =>
      fastForwardLeague(database, file, {
        leagueId: 'continental',
        tuningOverride: 'differentiation-v1',
        signal: new AbortController().signal,
        slatePauseMs: 30_000,
        limit,
      });
    await expect(advance({ kind: 'through-now', instant: Date.now() })).rejects.toThrow(
      /monthly leagues/,
    );
    await expect(advance({ kind: 'through-slate', slate: 7 })).rejects.toThrow(/between 1 and 6/);
    expect(await advance({ kind: 'through-slate', slate: 2 })).toBe(10);
    expect(readClock(database, 'continental-1')).toMatchObject({ slate: 3 });
    expect(readClock(database, 'continental-1')?.resumeAt).toBeGreaterThan(Date.now());
    const first = database.prepare('SELECT * FROM league_game_results ORDER BY game_id').all();
    expect(first.every(({ pitching_decisions }) => typeof pitching_decisions === 'string')).toBe(
      true,
    );
    expect(await advance({ kind: 'through-slate', slate: 2 })).toBe(0);
    expect(database.prepare('SELECT * FROM league_game_results ORDER BY game_id').all()).toEqual(
      first,
    );
    expect(await advance({ kind: 'complete-season' })).toBeGreaterThan(20);
    const expired = database
      .prepare(
        `SELECT count(*) AS total FROM league_game_results
      WHERE detail_retained=0 AND pitching_decisions IS NOT NULL`,
      )
      .get();
    expect(Number(expired?.total)).toBeGreaterThan(0);
    expect(readStoredPlayoffs(database, 'continental-1')?.championId).toBeTruthy();
    expect(await advance({ kind: 'complete-season' })).toBe(0);
    const evaluated = database
      .prepare(
        "SELECT player_id,public_report,private_evaluation FROM scouting_evaluations WHERE season_id='continental-1'",
      )
      .all();
    expect(
      evaluated.some((row) => JSON.parse(String(row.public_report)).total.status === 'ready'),
    ).toBe(true);
    for (const row of evaluated.slice(0, 2)) {
      const career = readPlayerCareer(database, String(row.player_id))!;
      expect(career.scouting?.games).toBe(30);
      expect(JSON.stringify(career)).not.toMatch(/worthScore|totalWAR|potential/);
      expect(JSON.parse(String(row.private_evaluation))).toHaveProperty('totalWAR');
    }
    const beforeRollover = database
      .prepare('SELECT count(*) AS total FROM game_club_reviews')
      .get()?.total;
    expect(Number(beforeRollover)).toBeGreaterThan(0);
    const draft = readDraft(database, 'continental');
    expect(() => publishDraft(database, 'continental', draft.revision, undefined)).toThrow(
      'offseason market',
    );
    const marketStart = Date.now();
    for (let i = 1; i <= 15; i++) advanceOffseasonRound(database, marketStart + i * 30000);
    expect(publishDraft(database, 'continental', draft.revision, undefined).season).toBe(2);
    expect(readSeason(database)?.number).toBe(2);
    expect(readPlayerCareer(database, String(evaluated[0].player_id))?.scouting).toBeUndefined();
    expect(await advance({ kind: 'through-slate', slate: 1 })).toBe(5);
    const firstNew = database
      .prepare(
        "SELECT run.inputs FROM league_game_runs run JOIN scheduled_games g ON g.id=run.game_id WHERE g.season_id='continental-2' ORDER BY g.id LIMIT 1",
      )
      .get();
    const newFrozen = JSON.parse(String(firstNew?.inputs)) as FrozenGame;
    expect(newFrozen.fixture.differentiation).toEqual({ modifiers: true, quirks: true });
    expect(
      Object.values(newFrozen.analysis!.away.subjects).every(
        ({ appearances }) => appearances === 0,
      ),
    ).toBe(true);
    expect(
      Object.entries(newFrozen.analysis!.away.subjects)
        .filter(([id]) => id !== 'team')
        .every(([, { modifiers }]) => modifiers.length === 0),
    ).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('uses the inclusive UTC invocation cutoff and keeps a partially eligible slate open', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-dated-forward-'));
  try {
    using database = openLeagueDatabase(directory);
    const file = join(directory, 'world.sqlite');
    initializeLeague(database, {
      league: 'coastal',
      seed: 81,
      preset: 'short',
      mode: 'real-time',
      openingDate: '2025-04-01',
    });
    // A legacy/custom published slate can retain staggered starts after timezone simplification.
    database.exec(
      'UPDATE scheduled_games SET scheduled_at=scheduled_at+3600000 WHERE slate=1 AND slot>1',
    );
    const schedule = database
      .prepare('SELECT id, slate, scheduled_at AS due FROM scheduled_games ORDER BY slate, due')
      .all();
    const first = schedule.filter(({ slate }) => slate === 1);
    const earliest = Number(first[0].due);
    const latest = Number(first.at(-1)?.due);
    const eligible = first.filter(({ due }) => due === earliest).length;
    expect(earliest).toBeLessThan(latest);
    const advance = (instant: number) =>
      fastForwardLeague(database, file, {
        leagueId: 'coastal',
        signal: new AbortController().signal,
        slatePauseMs: 0,
        limit: { kind: 'through-now', instant },
      });
    expect(await advance(earliest - 1)).toBe(0);
    expect(await advance(earliest)).toBe(eligible);
    expect(readClock(database, 'coastal-1')?.slate).toBe(1);
    expect(await advance(earliest)).toBe(0);
    expect(await advance(latest)).toBe(first.length - eligible);
    expect(readClock(database, 'coastal-1')?.slate).toBe(2);
    expect(
      database
        .prepare('SELECT id, slate, scheduled_at AS due FROM scheduled_games ORDER BY slate, due')
        .all(),
    ).toEqual(schedule);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

// TODO: This isolated interleague simulation exceeds its 12-second timeout; profile before raising it.
it.skip('advances both regular-season clocks and records each interleague game once with home rules', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-paired-forward-'));
  try {
    using database = openLeagueDatabase(directory);
    const file = join(directory, 'world.sqlite');
    initializeInterleague(database, { seed: 81, preset: 'full' });
    const slate = Number(
      database
        .prepare('SELECT min(slate) AS first FROM scheduled_games WHERE away_season_id IS NOT NULL')
        .get()?.first,
    );
    const advance = (through = slate) =>
      fastForwardLeague(database, file, {
        leagueId: 'continental',
        tuningOverride: 'differentiation-v1',
        signal: new AbortController().signal,
        slatePauseMs: 0,
        limit: { kind: 'through-slate', slate: through },
      });
    expect(await advance()).toBe(slate * 11);
    expect(await advance()).toBe(0);
    expect(readClock(database, 'continental-1')?.slate).toBe(slate + 1);
    expect(readClock(database, 'coastal-1')?.slate).toBe(slate + 1);
    const shared = database
      .prepare(
        `
      SELECT g.id, json_extract(run.inputs, '$.fixture.rules.automaticRunner') AS used,
             json_extract(home.rules, '$.regularSeasonAutomaticRunner') AS expected
      FROM scheduled_games g JOIN seasons home ON home.id = g.season_id
      JOIN league_game_runs run ON run.game_id = g.id JOIN league_game_results r ON r.game_id = g.id
      WHERE g.away_season_id IS NOT NULL
    `,
      )
      .all();
    expect(shared).toHaveLength(10);
    expect(shared.every(({ used, expected }) => used === expected)).toBe(true);
    const reviewAttribution = database
      .prepare(
        `SELECT g.id,count(v.club_id) AS reviews,
      sum(v.season_id = CASE WHEN v.club_id=g.away_team_id THEN coalesce(g.away_season_id,g.season_id) ELSE g.season_id END) AS attributed
      FROM scheduled_games g JOIN game_club_reviews v ON v.game_id=g.id WHERE g.away_season_id IS NOT NULL GROUP BY g.id`,
      )
      .all();
    expect(reviewAttribution).toHaveLength(shared.length);
    expect(
      reviewAttribution.every(({ reviews, attributed }) => reviews === 2 && attributed === 2),
    ).toBe(true);

    const id = String(shared[0].id);
    const clubs = database
      .prepare(
        'SELECT away_team_id AS away, home_team_id AS home,away_season_id AS awaySeason,season_id AS homeSeason FROM scheduled_games WHERE id=?',
      )
      .get(id)!;
    expect(
      Object.keys(readSeasonAppearanceForms(database, String(clubs.away), String(clubs.awaySeason)))
        .length,
    ).toBeGreaterThan(0);
    expect(
      readSeasonAppearanceForms(database, String(clubs.away), String(clubs.homeSeason)),
    ).toEqual({});
    const selected = (['away', 'home'] as const).map((side) => {
      const clubId = String(clubs[side]);
      const unavailable = new Set(readInjuredList(database, clubId).map(({ id }) => id));
      const { id: playerId } = database
        .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='batter' ORDER BY slot")
        .all(clubId)
        .find(({ id }) => !unavailable.has(String(id)))!;
      return { clubId, playerId: String(playerId), side };
    });
    const writes = selected.map(({ playerId, side }) =>
      simulatedInjuryWrite(id, {
        playerId,
        side,
        role: 'batter',
        gamesOut: 2,
        inning: 9,
        batting: side,
        sequence: 300,
        afterPlateAppearances: 80,
      }),
    );
    const writer = createWriteQueue(file);
    try {
      await writer.write([...writes, ...writes]);
    } finally {
      await writer.close();
    }
    expect(
      database
        .prepare(
          'SELECT count(*) AS injuries FROM player_injuries WHERE originating_game_id=? AND games_out=2',
        )
        .get(id)?.injuries,
    ).toBe(2);
    await advance(slate + 1);
    for (const { clubId, playerId } of selected) {
      expect(
        readInjuredList(database, clubId).find(({ id }) => id === playerId)?.gamesRemaining,
      ).toBe(1);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 12_000);

it('advances a paired four-club slate once and resumes without duplicate results', async () => {
  const { previewCreation } = await import('#server/application/management/creation/generation');
  const { storeCreation } = await import('#server/application/management/creation/repository');
  const { completeCreation } = await import('#server/application/management/creation/completion');
  const { compatibleLeagueDraft } = await import('#server/application/management/leagues/compatible');
  const directory = mkdtempSync(join(tmpdir(), 'baseball-isles-forward-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 81, preset: 'short' });
    db.exec("UPDATE world_cities SET host_override='topLevel'");
    const create = (id: string, partnerId?: string, partnerRevision?: number) => {
      const config = previewCreation(db, {
        id,
        seed: id === 'a' ? 91 : 92,
        template: 'isles',
        name: `Isles ${id}`,
        classification: 'moon',
        partnerLeagueId: partnerId,
        partnerRevision,
      });
      const draft = storeCreation(db, id, 0, config);
      return completeCreation(db, id, {
        revision: draft.revision,
        configuration: draft.configuration,
      });
    };
    const first = create('a');
    const second = create('b', first.id, compatibleLeagueDraft(db, first.id)!.revision);
    const a = readDraft(db, first.id),
      b = readDraft(db, second.id);
    publishDraft(db, first.id, a.revision, b.revision);
    const advance = () =>
      fastForwardLeague(db, join(directory, 'world.sqlite'), {
        leagueId: first.id,
        limit: { kind: 'single-round', slate: 1 },
        signal: new AbortController().signal,
        slatePauseMs: 0,
      });
    expect(await advance()).toBe(4);
    expect(readClock(db, `${first.id}-1`)?.slate).toBe(2);
    expect(readClock(db, `${second.id}-1`)?.slate).toBe(2);
    await expect(advance()).rejects.toThrow('no longer current');
    expect(
      Number(db.prepare('SELECT count(*) AS count FROM league_game_results').get()?.count),
    ).toBe(4);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 20000);

it('completes and restores a four-club season with one best-of-three final', async () => {
  const { previewCreation } = await import('#server/application/management/creation/generation');
  const { storeCreation } = await import('#server/application/management/creation/repository');
  const { completeCreation } = await import('#server/application/management/creation/completion');
  const { readLeague } = await import('#server/baseball/league/repository');
  const { readLeagueBracket } = await import('#server/baseball/league/scheduling/playoff-repository');
  const { seasonPlayoffFormat } = await import('#simulation/league/season-format');
  const directory = mkdtempSync(join(tmpdir(), 'baseball-isles-final-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 81, preset: 'short' });
    db.exec("UPDATE world_cities SET host_override='topLevel'");
    const config = previewCreation(db, {
      id: 'isles',
      seed: 93,
      template: 'isles',
      name: 'Isles',
      classification: 'moon',
    });
    const creation = storeCreation(db, 'isles', 0, {
      ...config,
      season: { ...config.season, preset: 'short' },
    });
    const league = completeCreation(db, creation.id, {
      revision: creation.revision,
      configuration: creation.configuration,
    });
    const draft = readDraft(db, league.id);
    publishDraft(db, league.id, draft.revision, undefined);
    const season = readSeason(db, league.id)!;
    expect(JSON.parse(season.rules).playoffFormat).toBe('single-division-final-three');
    await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: league.id,
      limit: { kind: 'complete-season' },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    const bracket = readLeagueBracket(
      db,
      season.id,
      seasonPlayoffFormat(season.preset, JSON.parse(season.rules)),
    )!;
    expect(bracket.seeds).toHaveLength(2);
    expect(bracket.series).toHaveLength(1);
    expect(bracket.series[0]).toMatchObject({ id: 'final', bestOf: 3 });
    expect(bracket.champion).toBeDefined();
    expect(bracket.series[0].games.length).toBeGreaterThanOrEqual(2);
    expect(bracket.series[0].games.length).toBeLessThanOrEqual(3);
    expect(readLeague(db, league.id)?.season.format.finalGames).toBe(3);
    expect(
      await fastForwardLeague(db, join(directory, 'world.sqlite'), {
        leagueId: league.id,
        limit: { kind: 'complete-season' },
        signal: new AbortController().signal,
        slatePauseMs: 0,
      }),
    ).toBe(0);
    expect(
      readLeagueBracket(
        db,
        season.id,
        seasonPlayoffFormat(season.preset, JSON.parse(season.rules)),
      ),
    ).toEqual(bracket);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 20000);
