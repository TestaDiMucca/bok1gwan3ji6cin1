import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { headlineSchema } from './schema.ts';
import { cleanHeadlines, publishHeadline, readHeadlines } from './headlines.ts';
import { gameHeadlines, injuryHeadline } from './game-headlines.ts';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createScorecard } from '#simulation/scoring/score-game';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { GameResult, NotableGameTracking } from '#models/game-result';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE leagues(id TEXT PRIMARY KEY,competition_kind TEXT);
    CREATE TABLE divisions(id TEXT PRIMARY KEY,league_id TEXT);
    CREATE TABLE teams(id TEXT PRIMARY KEY,division_id TEXT,name TEXT);
    CREATE TABLE seasons(id TEXT PRIMARY KEY,league_id TEXT,schedule_published INTEGER);
    INSERT INTO leagues VALUES('l','ordinary'),('farm','farm');
    INSERT INTO divisions VALUES('d','l'),('f','farm');
    INSERT INTO teams VALUES('t','d','Owls'),('u','f','Foxes');
    INSERT INTO seasons VALUES('s','l',1),('draft','l',0),('fs','farm',1);
    ${headlineSchema}`);
  return db;
}

it('publishes only eligible events once and expires them after 48 hours', () => {
  using db = database();
  const event = {
    id: 'game',
    kind: 'blowout',
    teamId: 't',
    seasonId: 's',
    now: 100,
    values: { score: '12–1', opponent: 'Bears' },
  } as const;
  publishHeadline(db, event);
  publishHeadline(db, event);
  publishHeadline(db, { ...event, id: 'draft', seasonId: 'draft' });
  publishHeadline(db, { ...event, id: 'farm', teamId: 'u', seasonId: 'fs' });
  expect(readHeadlines(db, 'l', 100)).toHaveLength(1);
  expect(readHeadlines(db, undefined, 100)).toHaveLength(0);
  const expiry = 100 + 48 * 60 * 60 * 1000;
  expect(readHeadlines(db, 'l', expiry)).toHaveLength(0);
  expect(cleanHeadlines(db, expiry)).toBe(1);
});

it('orders world headlines by time and keeps the selected wording on retry', () => {
  using db = database();
  const event = { kind: 'champion', teamId: 't', seasonId: 's' } as const;
  publishHeadline(db, { ...event, id: 'a', now: 1 });
  publishHeadline(db, { ...event, id: 'b', now: 2 });
  publishHeadline(db, { ...event, id: 'a', now: 3 });
  expect(readHeadlines(db, undefined, 4).map((x) => x.id)).toEqual(['b', 'a']);
});

it('keeps milestones after headline cleanup so retries cannot republish them', () => {
  using db = database();
  const event = {
    id: 'berth',
    kind: 'division',
    teamId: 't',
    seasonId: 's',
    now: 1,
    milestone: true,
  } as const;
  publishHeadline(db, event);
  cleanHeadlines(db, 1 + 48 * 60 * 60 * 1000);
  publishHeadline(db, { ...event, now: 2 + 48 * 60 * 60 * 1000 });
  expect(readHeadlines(db, undefined, 2 + 48 * 60 * 60 * 1000)).toHaveLength(0);
});

it('links game headlines to their subject and the box score', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const game = db.prepare('SELECT * FROM scheduled_games ORDER BY slate,slot LIMIT 1').get()!;
  const home = String(game.home_team_id);
  const player = String(
    db
      .prepare(
        "SELECT id FROM club_roster WHERE team_id=? AND role='batter' AND coalesce(json_extract(player,'$.twoWay.role'),'')<>'pitcher' LIMIT 1",
      )
      .get(home)!.id,
  );
  const pitcher = String(
    db.prepare("SELECT id FROM club_roster WHERE team_id=? AND role='pitcher' LIMIT 1").get(home)!
      .id,
  );
  const box = createScorecard(exhibitionFixture, 4).boxScore();
  const result: GameResult = {
    ...box,
    home: {
      ...box.home,
      runs: 4,
      innings: Array(14).fill(0),
      fielding: [
        {
          playerId: player,
          position: 'P',
          games: 1,
          starts: 1,
          outs: 3,
          putouts: 0,
          assists: 0,
          errors: 0,
          doublePlays: 0,
        },
      ],
    },
    away: { ...box.away, runs: 0, innings: Array(14).fill(0) },
    plays: [
      {
        inning: 14,
        batting: 'home',
        batterId: player,
        outcome: 'homeRun',
        outsRecorded: 0,
        scoredPlayerIds: [player, 'a', 'b', 'c'],
        pitches: [],
        runners: [],
        defense: [],
      },
    ],
  };
  const gameId = String(game.id);
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,
    away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,'{}',?,0,'final',14,'home',0,1,0,0,0,0)`,
  ).run(gameId, JSON.stringify({ result }));
  db.prepare(
    `INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter,counts_stats)
    VALUES(?,100,?,'{}',1)`,
  ).run(gameId, JSON.stringify(box));
  const tracking: NotableGameTracking = {
    status: 'complete',
    fieldersComplete: true,
    plays: [
      { kind: 'noHitter', side: 'home', teamId: home, playerId: pitcher, sequence: 1, inning: 14 },
    ],
  };
  gameHeadlines(db, gameId, tracking);
  injuryHeadline(db, gameId, player, home, 999);
  const headlines = readHeadlines(db, undefined, 100, 'all');
  const links = (suffix: string) =>
    headlines.find(({ id }) => id.endsWith(suffix))!.links.map(({ path }) => path);
  const gamePath = `/leagues/continental/games/${encodeURIComponent(gameId)}?team=${encodeURIComponent(home)}`;
  expect(links(':noHitter:home')).toEqual([`/player/${pitcher}`, gamePath]);
  expect(links(`:off-position:${player}`)).toEqual([`/player/${player}`, gamePath]);
  expect(links(`:injury:${player}`)).toEqual([`/player/${player}`, gamePath]);
  expect(links(':slam:0')).toEqual([`/player/${player}`, gamePath]);
  expect(links(':walkoff-rbi')).toEqual([`/player/${player}`, gamePath]);
  expect(links(':marathon')).toEqual([`/teams/${home}`, gamePath]);
  db.prepare(
    "UPDATE players SET player=json_set(player,'$.position','LF','$.secondaryPositions',json('[]')) WHERE id=?",
  ).run(player);
  const outfield = {
    ...result,
    home: {
      ...result.home,
      fielding: result.home.fielding!.map((line) => ({ ...line, position: 'CF' as const })),
    },
  };
  db.prepare('UPDATE league_game_runs SET snapshot=? WHERE game_id=?').run(
    JSON.stringify({ result: outfield }),
    gameId,
  );
  db.prepare('DELETE FROM headlines').run();
  gameHeadlines(db, gameId);
  expect(
    readHeadlines(db, undefined, 100, 'all').some(({ id }) =>
      id.endsWith(`:off-position:${player}`),
    ),
  ).toBe(false);
  db.prepare('UPDATE league_game_runs SET snapshot=?,inputs=? WHERE game_id=?').run(
    JSON.stringify({ result }),
    JSON.stringify({ fixture: { rules: { continuousBattingOrder: true } } }),
    gameId,
  );
  gameHeadlines(db, gameId);
  expect(
    readHeadlines(db, undefined, 100, 'all').some(({ id }) =>
      id.endsWith(`:off-position:${player}`),
    ),
  ).toBe(false);
  db.prepare("UPDATE league_game_runs SET snapshot=?,inputs='{}' WHERE game_id=?").run(
    JSON.stringify({ result }),
    gameId,
  );
  db.prepare('DELETE FROM headlines').run();
  gameHeadlines(db, gameId, {
    ...tracking,
    plays: [{ ...tracking.plays[0], playerId: undefined }],
  });
  expect(
    readHeadlines(db, undefined, 100, 'all')
      .find(({ id }) => id.endsWith(':noHitter:home'))
      ?.links.map(({ path }) => path),
  ).toEqual([`/teams/${home}`, gamePath]);
});
