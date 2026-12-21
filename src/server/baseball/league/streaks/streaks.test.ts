import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { GameEvent, PlayOutcome } from '#models/game-result';
import { inTransaction } from '#server/infrastructure/storage/database';
import { streakSchema } from './schema.ts';
import { pitchingStreakSchema } from './pitching-schema.ts';
import { streakActivationSchema } from './activation-schema.ts';
import { gameMetricSchema, gameMetricTables } from './game-metric-schema.ts';
import { qualityStartResult } from './game-metrics.ts';
import { recordLeagueStreakGame } from './record.ts';
import { readPitcherStreaks, readPlayerStreaks, readTeamStreaks } from './reader.ts';

function database(activate = true) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE leagues(id TEXT PRIMARY KEY);
    INSERT INTO leagues VALUES ('league'),('other-league');
    CREATE TABLE seasons(id TEXT PRIMARY KEY,league_id TEXT,number INTEGER);
    CREATE TABLE scheduled_games(id TEXT PRIMARY KEY,season_id TEXT,away_season_id TEXT,phase TEXT,
      slate INTEGER,slot INTEGER,away_slot INTEGER,away_team_id TEXT,home_team_id TEXT);
    CREATE VIEW season_schedule AS
      SELECT *,season_id AS calendar_season_id,slot AS calendar_slot FROM scheduled_games
      UNION ALL SELECT *,away_season_id,away_slot FROM scheduled_games WHERE away_season_id IS NOT NULL;
    CREATE TABLE league_game_results(game_id TEXT PRIMARY KEY,counts_stats INTEGER,forfeiting_side TEXT,box_score TEXT);
    CREATE TABLE league_game_runs(game_id TEXT PRIMARY KEY,cursor INTEGER,snapshot TEXT,inputs TEXT);
    CREATE TABLE league_game_events(game_id TEXT,sequence INTEGER,event TEXT);
    INSERT INTO seasons VALUES ('s1','league',1),('s2','league',2),('other','other-league',1);
    ${streakSchema}
    ${pitchingStreakSchema}
  `);
  if (activate) db.exec(streakActivationSchema);
  db.exec(gameMetricTables);
  return db;
}

function event(
  sequence: number,
  outcome: PlayOutcome,
  options: { player?: string; safe?: boolean } = {},
): GameEvent {
  const id = options.player ?? 'player';
  return {
    sequence,
    inning: 1,
    batting: 'away',
    batterId: id,
    pitcherId: 'pitcher',
    pitch: {
      kind: 'fastball',
      velocity: 90,
      x: 0,
      y: 0,
      outcome: 'inPlay',
      countBefore: { balls: 0, strikes: 0 },
    },
    play: {
      inning: 1,
      batting: 'away',
      batterId: id,
      outcome,
      outsRecorded: 0,
      scoredPlayerIds: [],
      pitches: [],
      defense: [],
      runners:
        outcome === 'fieldersChoice'
          ? [
              {
                playerId: id,
                from: 0,
                to: options.safe === false ? 1 : 2,
                result: options.safe === false ? 'out' : 'safe',
              },
            ]
          : [],
      ...(outcome === 'strikeout' && options.safe
        ? { uncaughtThirdStrike: { batterReached: true } }
        : {}),
    },
  };
}

type Game = {
  id: string;
  slate: number;
  slot?: number;
  season?: string;
  awaySeason?: string;
  awaySlot?: number;
  phase?: string;
  awayTeam?: string;
  homeTeam?: string;
  plays?: GameEvent[];
  hits?: number;
  atBats?: number;
  awayRuns?: number;
  homeRuns?: number;
  forfeit?: string;
  counts?: boolean;
  missingEvents?: boolean;
  extraBatters?: { playerId: string; atBats: number; hits: number }[];
  homePitchers?: {
    playerId: string;
    outs: number;
    runs: number;
    started?: boolean;
    details?: { earnedRuns: number };
  }[];
};

function save(db: DatabaseSync, game: Game) {
  const plays = game.plays ?? [];
  const batting =
    game.atBats === undefined
      ? []
      : [
          {
            playerId: 'player',
            atBats: game.atBats,
            hits: game.hits ?? 0,
            runs: 0,
            runsBattedIn: 0,
            walks: 0,
            strikeouts: 0,
          },
        ];
  const homePitchers = game.homePitchers ?? [{ playerId: 'pitcher', outs: 0, runs: 0 }];
  const totals = (lines: { outs: number; runs: number }[]) => ({
    outs: lines.reduce((sum, line) => sum + line.outs, 0),
    runs: lines.reduce((sum, line) => sum + line.runs, 0),
  });
  const away = {
    runs: game.awayRuns ?? 0,
    batting: [...batting, ...(game.extraBatters ?? [])],
    pitching: { outs: 0, runs: 0 },
    pitchingAppearances: [{ playerId: 'away-pitcher', outs: 0, runs: 0 }],
  };
  const home = {
    runs: game.homeRuns ?? 0,
    batting: [],
    pitching: totals(homePitchers),
    pitchingAppearances: homePitchers,
  };
  db.prepare('INSERT INTO scheduled_games VALUES(?,?,?,?,?,?,?,?,?)').run(
    game.id,
    game.season ?? 's1',
    game.awaySeason ?? null,
    game.phase ?? 'regular',
    game.slate,
    game.slot ?? 1,
    game.awaySlot ?? null,
    game.awayTeam ?? 'away',
    game.homeTeam ?? 'home',
  );
  db.prepare('INSERT INTO league_game_runs VALUES(?,?,?,?)').run(
    game.id,
    plays.length,
    JSON.stringify({ result: { plays: plays.map(({ play }) => play) } }),
    JSON.stringify({
      fixture: {
        rules: { regulationInnings: 9, automaticRunner: false },
        home: { startingPitcher: { id: homePitchers[0]?.playerId } },
        away: { startingPitcher: { id: 'away-pitcher' } },
      },
    }),
  );
  db.prepare('INSERT INTO league_game_results VALUES(?,?,?,?)').run(
    game.id,
    Number(game.counts ?? true),
    game.forfeit ?? null,
    JSON.stringify({ away, home }),
  );
  if (!game.missingEvents) {
    const insert = db.prepare('INSERT INTO league_game_events VALUES(?,?,?)');
    for (const play of plays) insert.run(game.id, play.sequence, JSON.stringify(play));
  }
  inTransaction(db, () => recordLeagueStreakGame(db, game.id));
}

describe('league streak observations', () => {
  it('migrates existing saves without reusing at-bat streaks or losing scoreless outs', () => {
    using db = database();
    save(db, { id: 'old', slate: 1, atBats: 1, hits: 1, plays: [event(1, 'single')] });
    db.exec(`
      DROP TABLE league_game_streak_metrics;
      DROP TABLE league_game_metric_boundaries;
      CREATE TABLE players(id TEXT PRIMARY KEY);
      INSERT INTO players VALUES('player'),('pitcher');
      CREATE TABLE stats_current_extra_streaks (
        league_id TEXT NOT NULL REFERENCES leagues(id), phase TEXT NOT NULL,
        player_id TEXT NOT NULL REFERENCES players(id), metric TEXT NOT NULL, value INTEGER,
        PRIMARY KEY(league_id,phase,player_id,metric)
      );
      INSERT INTO stats_current_extra_streaks VALUES
        ('league','regular','player','reaching',12),('league','regular','pitcher','scoreless',9);
    `);
    db.exec(gameMetricSchema);
    expect(db.prepare('SELECT metric,value FROM stats_current_extra_streaks').all()).toMatchObject([
      { metric: 'scoreless', value: 9 },
    ]);
    expect(db.prepare('SELECT game_id FROM league_game_metric_boundaries').get()?.game_id).toBe(
      'old',
    );
    expect(readPlayerStreaks(db, 'league', 'regular', 'player').reaching.current).toBeNull();
    save(db, { id: 'new', slate: 2, atBats: 1, hits: 1, plays: [event(1, 'single')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player').reaching.current).toBe(1);
  });

  it('counts quality starts using outs and earned runs charged to the starter', () => {
    expect(
      [17, 18, 20, 18, 18].map((outs, i) => qualityStartResult(outs, [0, 3, 4, undefined, 0][i])),
    ).toEqual(['-', '+', '-', '?', '+']);
    using db = database();
    const starter = (outs: number, earnedRuns: number) => ({
      playerId: 'pitcher',
      outs,
      runs: earnedRuns + 1,
      started: true,
      details: { earnedRuns },
    });
    save(db, { id: 'later', slate: 3, homePitchers: [starter(20, 3)] });
    save(db, { id: 'first', slate: 1, homePitchers: [starter(18, 3)] });
    save(db, {
      id: 'relief',
      slate: 2,
      homePitchers: [
        { playerId: 'other-starter', outs: 15, runs: 0, started: true, details: { earnedRuns: 0 } },
        { ...starter(3, 0), started: false },
      ],
    });
    expect(readPitcherStreaks(db, 'league', 'regular', 'pitcher').qualityStarts).toMatchObject({
      current: 2,
      allTime: 2,
    });
    save(db, { id: 'short', slate: 4, homePitchers: [starter(17, 0)] });
    save(db, { id: 'earned', slate: 5, homePitchers: [starter(18, 4)] });
    expect(readPitcherStreaks(db, 'league', 'regular', 'pitcher').qualityStarts).toMatchObject({
      current: 0,
      allTime: 2,
    });
    save(db, {
      id: 'unknown',
      slate: 6,
      homePitchers: [{ playerId: 'pitcher', outs: 18, runs: 0, started: true }],
    });
    expect(readPitcherStreaks(db, 'league', 'regular', 'pitcher').qualityStarts).toMatchObject({
      current: null,
      allTime: null,
    });
    save(db, { id: 'after', slate: 7, homePitchers: [starter(18, 1)] });
    expect(readPitcherStreaks(db, 'league', 'regular', 'pitcher').qualityStarts.current).toBeNull();
    save(db, { id: 'break', slate: 8, homePitchers: [starter(18, 4)] });
    save(db, { id: 'restart', slate: 9, homePitchers: [starter(18, 0)] });
    expect(readPitcherStreaks(db, 'league', 'regular', 'pitcher').qualityStarts.current).toBe(1);
  });

  it('starts new game metrics after the migration boundary without counting earlier finals', () => {
    using db = database();
    save(db, {
      id: 'old',
      slate: 1,
      atBats: 1,
      hits: 1,
      plays: [event(1, 'single')],
      homePitchers: [
        { playerId: 'pitcher', outs: 18, runs: 0, started: true, details: { earnedRuns: 0 } },
      ],
    });
    db.exec("INSERT INTO league_game_metric_boundaries VALUES('league','regular',1,1,1,'old')");
    expect(readPlayerStreaks(db, 'league', 'regular', 'player').reaching.current).toBeNull();
    expect(readPitcherStreaks(db, 'league', 'regular', 'pitcher').qualityStarts.current).toBeNull();
    save(db, {
      id: 'new',
      slate: 2,
      atBats: 1,
      hits: 1,
      plays: [event(1, 'single')],
      homePitchers: [
        { playerId: 'pitcher', outs: 18, runs: 0, started: true, details: { earnedRuns: 0 } },
      ],
    });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player').reaching.current).toBe(1);
    expect(readPitcherStreaks(db, 'league', 'regular', 'pitcher').qualityStarts.current).toBe(1);
  });
  it('counts reaching games in schedule order, not final order', () => {
    using db = database();
    save(db, {
      id: 'later',
      slate: 1,
      slot: 2,
      awayRuns: 1,
      atBats: 2,
      hits: 1,
      plays: [event(1, 'groundout'), event(2, 'single')],
    });
    save(db, {
      id: 'first',
      slate: 1,
      slot: 1,
      awayRuns: 1,
      atBats: 2,
      hits: 1,
      plays: [event(1, 'single'), event(2, 'fieldersChoice')],
    });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      hitting: { current: 2, allTime: 2 },
      reaching: { current: 2, allTime: 2 },
    });
    expect(readTeamStreaks(db, 'league', 'regular', 'away').wins).toMatchObject({
      current: 2,
      allTime: 2,
    });
  });

  it('ignores neutral plate appearances and credits safe errors, choices and uncaught strikes', () => {
    using db = database();
    save(db, {
      id: 'one',
      slate: 1,
      atBats: 4,
      hits: 1,
      plays: [
        event(1, 'single'),
        event(2, 'walk'),
        event(3, 'hitByPitch'),
        event(4, 'sacrificeBunt'),
        event(5, 'reachedOnError'),
        event(6, 'fieldersChoice'),
        event(7, 'strikeout', { safe: true }),
      ],
    });
    save(db, { id: 'neutral', slate: 2, atBats: 0, plays: [event(1, 'walk')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      hitting: { current: 1, allTime: 1 },
      reaching: { current: 2, allTime: 2 },
    });
    save(db, { id: 'sf', slate: 3, atBats: 0, plays: [event(1, 'sacrificeFly')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      hitting: { current: 0, allTime: 1 },
      reaching: { current: 2, allTime: 2 },
    });
    save(db, {
      id: 'failure',
      slate: 4,
      atBats: 1,
      plays: [event(1, 'fieldersChoice', { safe: false })],
    });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player').reaching).toMatchObject({
      current: 0,
      allTime: 2,
    });
  });

  it('isolates phases and leagues, follows players across seasons, and handles forfeits and ties', () => {
    using db = database();
    save(db, {
      id: 'shared',
      season: 'other',
      awaySeason: 's1',
      awaySlot: 2,
      slate: 1,
      atBats: 1,
      hits: 1,
      awayRuns: 1,
      plays: [event(1, 'single')],
    });
    save(db, {
      id: 'new-club',
      season: 's2',
      slate: 1,
      awayTeam: 'new',
      atBats: 1,
      hits: 1,
      plays: [event(1, 'single')],
      forfeit: 'home',
      counts: false,
    });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player').hitting.current).toBe(1);
    expect(readPlayerStreaks(db, 'other-league', 'regular', 'player').observedGames).toBe(0);
    expect(readTeamStreaks(db, 'league', 'regular', 'new').wins.current).toBe(1);
    expect(readTeamStreaks(db, 'other-league', 'regular', 'home').losses.current).toBe(1);
    save(db, { id: 'tie', season: 's2', slate: 2, awayTeam: 'new' });
    expect(readTeamStreaks(db, 'league', 'regular', 'new')).toMatchObject({
      wins: { current: 0, allTime: 1 },
      losses: { current: 0, allTime: 0 },
    });
    save(db, {
      id: 'post',
      season: 's2',
      phase: 'postseason',
      slate: 3,
      atBats: 1,
      hits: 1,
      plays: [event(1, 'single')],
    });
    expect(readPlayerStreaks(db, 'league', 'postseason', 'player').hitting.current).toBe(1);
  });

  it('marks missing evidence unknown, preserves pitching evidence and retries once', () => {
    using db = database();
    save(db, {
      id: 'missing',
      slate: 1,
      atBats: 1,
      plays: [event(1, 'groundout')],
      missingEvents: true,
    });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      hitting: { current: 0 },
      reaching: { current: null, allTime: null },
      incompleteGames: 0,
      hittingStatus: 'complete',
      status: 'incomplete',
    });
    expect(inTransaction(db, () => recordLeagueStreakGame(db, 'missing'))).toBe(false);
    const evidence = JSON.parse(
      String(
        db.prepare('SELECT pitching_evidence FROM league_streak_games').get()?.pitching_evidence,
      ),
    );
    expect(evidence).toMatchObject({ status: 'unknown', sourceComplete: false, events: [] });
    save(db, { id: 'known', slate: 2, atBats: 1, plays: [event(1, 'groundout')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player').reaching).toMatchObject({
      current: 0,
      allTime: null,
    });
    const stored = JSON.parse(
      String(
        db.prepare("SELECT pitching_evidence FROM league_streak_games WHERE game_id='known'").get()
          ?.pitching_evidence,
      ),
    );
    db.exec("DELETE FROM league_game_events WHERE game_id='known'");
    expect(stored.events[0]).toMatchObject({
      sequence: 1,
      pitcherId: 'pitcher',
      play: { outcome: 'groundout' },
    });
  });

  it('marks results pending until an earlier final arrives', () => {
    using db = database();
    db.prepare('INSERT INTO scheduled_games VALUES(?,?,?,?,?,?,?,?,?)').run(
      'first',
      's1',
      null,
      'regular',
      1,
      1,
      null,
      'away',
      'home',
    );
    save(db, {
      id: 'later',
      slate: 1,
      slot: 2,
      awayRuns: 1,
      atBats: 1,
      hits: 1,
      plays: [event(1, 'single')],
    });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      status: 'pending',
      pendingEarlierGames: 1,
      hitting: { current: null, allTime: null, observedMax: null },
    });
    expect(readTeamStreaks(db, 'league', 'regular', 'away')).toMatchObject({
      status: 'pending',
      wins: { current: null, allTime: null },
    });
    expect(readPitcherStreaks(db, 'league', 'regular', 'pitcher')).toMatchObject({
      status: 'pending',
      scorelessOuts: { current: null, allTime: null },
    });
    db.prepare("DELETE FROM scheduled_games WHERE id='first'").run();
    save(db, { id: 'first', slate: 1, slot: 1, atBats: 1, plays: [event(1, 'groundout')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      status: 'complete',
      hitting: { current: 1, allTime: 1 },
    });
  });

  it('retains a known current break after an unresolved earlier game', () => {
    using db = database();
    db.prepare('INSERT INTO scheduled_games VALUES(?,?,?,?,?,?,?,?,?)').run(
      'unresolved',
      's1',
      null,
      'regular',
      1,
      1,
      null,
      'away',
      'home',
    );
    const hit = event(1, 'homeRun');
    const homer = {
      ...hit,
      play: {
        ...hit.play!,
        outsRecorded: 0,
        scoredPlayerIds: ['player'],
        runners: [{ playerId: 'player', from: 0, to: 4, result: 'run' }],
      },
    } as GameEvent;
    save(db, {
      id: 'later-run',
      slate: 1,
      slot: 2,
      awayRuns: 1,
      homeRuns: 2,
      atBats: 1,
      hits: 1,
      plays: [homer],
      homePitchers: [{ playerId: 'pitcher', outs: 0, runs: 1 }],
    });
    expect(readPitcherStreaks(db, 'league', 'regular', 'pitcher')).toMatchObject({
      status: 'pending',
      scorelessOuts: { current: 0, allTime: null },
    });
    expect(readTeamStreaks(db, 'league', 'regular', 'away')).toMatchObject({
      status: 'pending',
      wins: { current: 0, allTime: null },
      losses: { current: null, allTime: null },
    });
    save(db, {
      id: 'later-break',
      slate: 1,
      slot: 3,
      atBats: 1,
      plays: [event(1, 'groundout')],
    });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      status: 'pending',
      hitting: { current: 0, allTime: null },
      reaching: { current: 0, allTime: null },
    });
    expect(readTeamStreaks(db, 'league', 'regular', 'away')).toMatchObject({
      status: 'pending',
      wins: { current: 0, allTime: null },
      losses: { current: 0, allTime: null },
    });
    db.prepare('INSERT INTO scheduled_games VALUES(?,?,?,?,?,?,?,?,?)').run(
      'second-unresolved',
      's1',
      null,
      'regular',
      1,
      4,
      null,
      'away',
      'home',
    );
    save(db, { id: 'later-neutral', slate: 1, slot: 5, atBats: 0, plays: [event(1, 'walk')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      status: 'pending',
      hitting: { current: null, allTime: null },
      reaching: { current: null, allTime: null },
    });
  });

  it('rolls back the final and its observations together', () => {
    using db = database();
    db.prepare('INSERT INTO scheduled_games VALUES(?,?,?,?,?,?,?,?,?)').run(
      'rollback',
      's1',
      null,
      'regular',
      1,
      1,
      null,
      'away',
      'home',
    );
    db.prepare('INSERT INTO league_game_runs VALUES(?,?,?,?)').run(
      'rollback',
      0,
      JSON.stringify({ result: { plays: [] } }),
      '{}',
    );
    const box = JSON.stringify({
      away: { runs: 1, batting: [] },
      home: { runs: 0, batting: [] },
    });
    expect(() =>
      inTransaction(db, () => {
        db.prepare('INSERT INTO league_game_results VALUES(?,?,?,?)').run('rollback', 1, null, box);
        recordLeagueStreakGame(db, 'rollback');
        throw new Error('forced rollback');
      }),
    ).toThrow('forced rollback');
    expect(db.prepare('SELECT * FROM league_game_results').all()).toHaveLength(0);
    expect(db.prepare('SELECT * FROM league_streak_games').all()).toHaveLength(0);
    expect(db.prepare('SELECT * FROM league_streak_observations').all()).toHaveLength(0);
  });

  it('does not backfill older finals and continues a player across teams and seasons', () => {
    using db = database();
    save(db, { id: 'old', slate: 1, atBats: 1, hits: 1, plays: [event(1, 'single')] });
    db.exec('DELETE FROM league_streak_observations; DELETE FROM league_streak_games;');
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      status: 'no-observations',
      observedGames: 0,
      hitting: { current: null },
    });
    save(db, { id: 'active', slate: 2, atBats: 1, hits: 1, plays: [event(1, 'single')] });
    save(db, {
      id: 'transfer',
      season: 's2',
      slate: 1,
      awayTeam: 'new',
      atBats: 1,
      hits: 1,
      plays: [event(1, 'single')],
    });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      status: 'complete',
      observedGames: 2,
      hitting: { current: 2, allTime: 2 },
    });
  });

  it('does not guess whether a fielder’s choice reached first', () => {
    using db = database();
    const choice = event(1, 'fieldersChoice');
    const ambiguous = { ...choice, play: { ...choice.play!, runners: [] } } as GameEvent;
    save(db, { id: 'ambiguous', slate: 1, atBats: 1, plays: [ambiguous] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      status: 'incomplete',
      reaching: { current: null, allTime: null },
    });
  });

  it('keeps a known reach despite ambiguous plate appearances in the same game', () => {
    using db = database();
    const choice = event(1, 'fieldersChoice');
    const ambiguous = { ...choice, play: { ...choice.play!, runners: [] } } as GameEvent;
    save(db, { id: 'uncertain', slate: 1, atBats: 2, plays: [ambiguous, event(2, 'groundout')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player').reaching.current).toBeNull();
    const strike = event(2, 'strikeout', { player: 'replacement', safe: true });
    const split = {
      ...strike,
      play: { ...strike.play!, strikeoutBatterId: 'player' },
    } as GameEvent;
    save(db, {
      id: 'known',
      slate: 2,
      atBats: 1,
      hits: 1,
      extraBatters: [{ playerId: 'replacement', atBats: 0, hits: 0 }],
      plays: [event(1, 'single'), split],
    });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player').reaching).toMatchObject({
      current: null,
      observedMax: 1,
    });
    db.exec("UPDATE league_streak_games SET batting_complete=0 WHERE game_id='known'");
    expect(readPlayerStreaks(db, 'league', 'regular', 'player').reaching.observedMax).toBe(1);
  });

  it('folds pitching outs across scheduled games and isolates league and phase', () => {
    using db = database();
    const out = (sequence: number) => {
      const base = event(sequence, 'groundout');
      return { ...base, play: { ...base.play!, outsRecorded: 1 } } as GameEvent;
    };
    save(db, {
      id: 'later-pitching',
      slate: 2,
      atBats: 2,
      plays: [out(1), out(2)],
      homePitchers: [{ playerId: 'pitcher', outs: 2, runs: 0 }],
    });
    save(db, {
      id: 'earlier-pitching',
      slate: 1,
      atBats: 3,
      plays: [out(1), out(2), out(3)],
      homePitchers: [{ playerId: 'pitcher', outs: 3, runs: 0 }],
    });
    save(db, {
      id: 'post-pitching',
      phase: 'postseason',
      slate: 3,
      atBats: 1,
      plays: [out(1)],
      homePitchers: [{ playerId: 'pitcher', outs: 1, runs: 0 }],
    });
    save(db, {
      id: 'other-pitching',
      season: 'other',
      awaySeason: 's1',
      awaySlot: 1,
      slate: 4,
      atBats: 1,
      plays: [out(1)],
      homePitchers: [{ playerId: 'pitcher', outs: 1, runs: 0 }],
    });
    expect(readPitcherStreaks(db, 'league', 'regular', 'pitcher')).toMatchObject({
      status: 'complete',
      scorelessOuts: { current: 5, allTime: 5 },
      observedGames: 2,
    });
    expect(readPitcherStreaks(db, 'league', 'postseason', 'pitcher').scorelessOuts.current).toBe(1);
    expect(readPitcherStreaks(db, 'other-league', 'regular', 'pitcher').scorelessOuts.current).toBe(
      1,
    );
  });

  it('keeps other players and known hitting breaks available when reaching is ambiguous', () => {
    using db = database();
    const choice = event(1, 'fieldersChoice');
    const ambiguous = { ...choice, play: { ...choice.play!, runners: [] } } as GameEvent;
    save(db, {
      id: 'subjects',
      slate: 1,
      atBats: 1,
      extraBatters: [{ playerId: 'other', atBats: 1, hits: 1 }],
      plays: [ambiguous, event(2, 'single', { player: 'other' })],
    });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      hittingStatus: 'complete',
      hitting: { current: 0 },
      reachingStatus: 'incomplete',
      reaching: { current: null },
    });
    expect(readPlayerStreaks(db, 'league', 'regular', 'other')).toMatchObject({
      status: 'complete',
      hitting: { current: 1 },
      reaching: { current: 1 },
    });
  });

  it('does not attribute a safe uncaught third strike across a split batter', () => {
    using db = database();
    const strike = event(1, 'strikeout', { player: 'replacement', safe: true });
    const split = {
      ...strike,
      play: { ...strike.play!, strikeoutBatterId: 'player' },
    } as GameEvent;
    save(db, {
      id: 'split',
      slate: 1,
      atBats: 1,
      extraBatters: [{ playerId: 'replacement', atBats: 0, hits: 0 }],
      plays: [split],
    });
    for (const id of ['player', 'replacement'])
      expect(readPlayerStreaks(db, 'league', 'regular', id)).toMatchObject({
        reachingStatus: 'incomplete',
        reaching: { current: null },
      });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player').hitting.current).toBe(0);
  });

  it('recovers current batting streaks after a later known break, but not all-time records', () => {
    using db = database();
    save(db, { id: 'gap-batting', slate: 1 });
    db.prepare(
      "UPDATE league_streak_games SET batting_complete=0 WHERE game_id='gap-batting'",
    ).run();
    save(db, { id: 'hit-before-break', slate: 2, atBats: 1, hits: 1, plays: [event(1, 'single')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      status: 'incomplete',
      hitting: { current: null, allTime: null },
      reaching: { current: null, allTime: null },
    });
    save(db, { id: 'neutral-after-gap', slate: 3, atBats: 0, plays: [event(1, 'walk')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      hitting: { current: null },
      reaching: { current: null },
    });
    save(db, { id: 'batting-break', slate: 4, atBats: 1, plays: [event(1, 'groundout')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      status: 'incomplete',
      hitting: { current: 0, allTime: null },
      reaching: { current: 0, allTime: null },
    });
    save(db, { id: 'hit-after-break', slate: 5, atBats: 1, hits: 1, plays: [event(1, 'single')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      hitting: { current: 1, allTime: null },
      reaching: { current: 1, allTime: null },
    });
    save(db, { id: 'later-gap', slate: 6, atBats: 1, plays: [event(1, 'groundout')] });
    db.prepare("UPDATE league_streak_games SET batting_complete=0 WHERE game_id='later-gap'").run();
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      hitting: { current: 0, allTime: null },
      reaching: { current: 0, allTime: null },
    });
    save(db, { id: 'unobserved-gap', slate: 7 });
    db.prepare(
      "UPDATE league_streak_games SET batting_complete=0 WHERE game_id='unobserved-gap'",
    ).run();
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      hitting: { current: null, allTime: null },
      reaching: { current: null, allTime: null },
    });
  });

  it('recovers current pitching outs only after a later known charged run', () => {
    using db = database();
    save(db, { id: 'gap-pitching', slate: 1 });
    db.prepare(
      "UPDATE league_pitching_streak_games SET complete=0 WHERE game_id='gap-pitching'",
    ).run();
    const hit = event(1, 'homeRun');
    const homer = {
      ...hit,
      play: {
        ...hit.play!,
        outsRecorded: 0,
        scoredPlayerIds: ['player'],
        runners: [{ playerId: 'player', from: 0, to: 4, result: 'run' }],
      },
    } as GameEvent;
    save(db, {
      id: 'pitching-break',
      slate: 2,
      atBats: 1,
      hits: 1,
      plays: [homer],
      homePitchers: [{ playerId: 'pitcher', outs: 0, runs: 1 }],
    });
    db.prepare(
      "UPDATE league_pitching_streak_games SET complete=0 WHERE game_id='pitching-break'",
    ).run();
    expect(readPitcherStreaks(db, 'league', 'regular', 'pitcher')).toMatchObject({
      status: 'incomplete',
      scorelessOuts: { current: 0, allTime: null },
    });
    const play = event(1, 'groundout');
    const out = { ...play, play: { ...play.play!, outsRecorded: 1 } } as GameEvent;
    save(db, {
      id: 'after-pitching-break',
      slate: 3,
      atBats: 1,
      plays: [out],
      homePitchers: [{ playerId: 'pitcher', outs: 1, runs: 0 }],
    });
    expect(readPitcherStreaks(db, 'league', 'regular', 'pitcher')).toMatchObject({
      status: 'incomplete',
      scorelessOuts: { current: 1, allTime: null },
    });
  });

  it('uses the recorded batter movement on a multi-out play', () => {
    using db = database();
    const play = event(1, 'doublePlay');
    const safe = {
      ...play,
      play: {
        ...play.play!,
        outsRecorded: 2,
        runners: [{ playerId: 'player', from: 0, to: 1, result: 'safe' }],
      },
    } as GameEvent;
    save(db, { id: 'multi-out', slate: 1, atBats: 1, plays: [safe] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player').reaching.current).toBe(1);
  });

  it('marks a missing team decision incomplete instead of treating it as a tie', () => {
    using db = database();
    save(db, { id: 'missing-score', slate: 1 });
    db.exec(`
        DELETE FROM league_streak_observations;
        DELETE FROM league_streak_games;
        UPDATE league_game_results SET box_score=json_set(box_score,'$.home.runs',NULL);
      `);
    inTransaction(db, () => recordLeagueStreakGame(db, 'missing-score'));
    expect(readTeamStreaks(db, 'league', 'regular', 'away')).toMatchObject({
      status: 'incomplete',
      wins: { current: null, allTime: null },
    });
  });

  it('preserves previously tracked games when establishing the activation boundary', () => {
    using db = database(false);
    save(db, { id: 'old', slate: 1, atBats: 1, plays: [event(1, 'groundout')] });
    db.exec('DELETE FROM league_streak_games;');
    save(db, { id: 'tracked', slate: 2, atBats: 1, hits: 1, plays: [event(1, 'single')] });
    db.exec(streakActivationSchema);
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      status: 'complete',
      activation: { gameId: 'old' },
      observedGames: 1,
      hitting: { current: 1, allTime: 1 },
    });
  });

  it('excludes pre-activation schedule gaps and exposes the boundary', () => {
    using db = database(false);
    db.prepare('INSERT INTO scheduled_games VALUES(?,?,?,?,?,?,?,?,?)').run(
      'gap',
      's1',
      null,
      'regular',
      1,
      1,
      null,
      'away',
      'home',
    );
    save(db, { id: 'old', slate: 2, atBats: 1, hits: 1, plays: [event(1, 'single')] });
    db.exec('DELETE FROM league_streak_games;');
    db.exec(streakActivationSchema);
    db.exec("INSERT INTO league_game_metric_boundaries VALUES('league','regular',1,2,1,'old')");
    save(db, { id: 'new', slate: 3, atBats: 1, hits: 1, plays: [event(1, 'single')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      status: 'complete',
      pendingEarlierGames: 0,
      hitting: { current: 1, allTime: 1 },
      activation: { seasonNumber: 1, slate: 2, gameId: 'old' },
    });
    db.prepare("DELETE FROM scheduled_games WHERE id='gap'").run();
    save(db, { id: 'gap', slate: 1, atBats: 1, plays: [event(1, 'groundout')] });
    expect(readPlayerStreaks(db, 'league', 'regular', 'player')).toMatchObject({
      status: 'complete',
      observedGames: 1,
      hitting: { current: 1 },
    });
  });
});
