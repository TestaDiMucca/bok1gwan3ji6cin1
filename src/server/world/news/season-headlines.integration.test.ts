import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { clinchHeadlines, halfwayHeadline, seasonPublishedHeadline } from './season-headlines.ts';
import { clubhouseHeadlines } from './clubhouse-headlines.ts';
import { readHeadlines } from './headlines.ts';
import type { GameResult } from '#models/game-result';
import { createScorecard } from '#simulation/scoring/score-game';
import { exhibitionFixture } from '#fixtures/exhibition';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';

it('announces published seasons once and never announces a draft', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 29, preset: 'short' });
  const season = String(db.prepare('SELECT id FROM seasons LIMIT 1').get()!.id);
  seasonPublishedHeadline(db, season, Date.now());
  expect(readHeadlines(db).filter((h) => h.id === 'published:' + season)).toHaveLength(1);
  expect(
    db.prepare('SELECT level FROM headlines WHERE id=?').get('published:' + season)?.level,
  ).toBe('world');
  db.prepare('UPDATE seasons SET schedule_published=0 WHERE id=?').run(season);
  db.prepare('DELETE FROM headlines WHERE id=?').run('published:' + season);
  seasonPublishedHeadline(db, season, Date.now());
  expect(readHeadlines(db).some((h) => h.id === 'published:' + season)).toBe(false);
});

it('keeps team stories on the team feed and reports actual ejections and performance changes', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 31, preset: 'short' });
  const season = db.prepare('SELECT id,league_id FROM seasons LIMIT 1').get()!;
  const team = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? LIMIT 1')
    .get(season.id!)!;
  const players = db
    .prepare('SELECT id FROM club_roster WHERE team_id=? LIMIT 2')
    .all(team.team_id!);
  const [old, replacement] = players.map((p) => String(p.id));
  const side = {
    teamId: String(team.team_id),
    seasonId: String(season.id),
    now: Date.now(),
    links: [],
  };
  const result: GameResult = {
    ...createScorecard(exhibitionFixture, 4).boxScore(),
    plays: [],
    ejections: [
      {
        side: 'home',
        playerId: old,
        role: 'batter',
        reason: 'rage',
        sequence: 1,
        inning: 2,
        batting: 'home',
        afterPlateAppearances: 1,
      },
    ],
  };
  const frozen = {
    fixture: {
      home: {
        managerStrategy: { managerId: 'manager', plan: { completedGames: 3 } },
        lineup: [{ id: replacement, position: 'C' }],
        openingChanges: [
          {
            reason: 'performance',
            player: { id: replacement },
            replaces: { id: old },
            position: 'C',
          },
        ],
      },
      away: {},
    },
  };
  clubhouseHeadlines(db, 'game', result, JSON.stringify(frozen), { home: side, away: side });
  const stories = readHeadlines(db, String(season.league_id), side.now, 'league', 0, side.teamId);
  expect(stories.map((h) => h.id)).toEqual(
    expect.arrayContaining(['game:ejection:' + old, 'game:performance-bench:home:' + old]),
  );
  expect(readHeadlines(db, String(season.league_id)).some((h) => h.id.startsWith('game:'))).toBe(
    false,
  );
  const manager = readSeasonManager(db, String(season.id), side.teamId)!;
  clubhouseHeadlines(
    db,
    'meeting',
    {
      ...result,
      ejections: [],
      managerEjections: [
        {
          side: 'home',
          managerId: manager.id,
          reason: 'afterPlayerEjection',
          sequence: 2,
          inning: 2,
          batting: 'home',
          afterPlateAppearances: 1,
        },
      ],
    },
    JSON.stringify({
      fixture: {
        home: { managerStrategy: { managerId: manager.id, plan: { completedGames: 3 } } },
        away: {},
      },
      analysis: { home: { regrouped: true }, away: {} },
    }),
    { home: side, away: side },
  );
  expect(
    readHeadlines(db, String(season.league_id), side.now, 'league', 0, side.teamId).map(
      (h) => h.id,
    ),
  ).toEqual(
    expect.arrayContaining(['meeting:manager-ejection:' + manager.id, 'meeting:regrouping:home']),
  );
});

it('announces the midpoint leader and only guaranteed playoff berths', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 35, preset: 'short' });
  const season = String(db.prepare('SELECT id FROM seasons LIMIT 1').get()!.id);
  const games = db
    .prepare(
      "SELECT id,home_team_id,away_team_id FROM scheduled_games WHERE season_id=? AND phase='regular' ORDER BY slate,slot",
    )
    .all(season);
  const leader = games[0].away_team_id;
  const run =
    db.prepare(`INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,
    away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES(?,'{}','{}',0,'final',9,'home',?,?,0,0,0,0)`);
  const result = db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES(?,100,'{}','{}')",
  );
  const finish = (game: (typeof games)[number]) => {
    const awayWins = game.away_team_id === leader;
    run.run(game.id, Number(awayWins), Number(!awayWins));
    result.run(game.id);
  };
  const half = Math.ceil(games.length / 2);
  games.slice(0, half - 1).forEach(finish);
  halfwayHeadline(db, season, 100);
  expect(
    db.prepare("SELECT 1 FROM headlines WHERE kind IN ('halfway','halfwayTie')").get(),
  ).toBeUndefined();
  finish(games[half - 1]);
  halfwayHeadline(db, season, 100);
  halfwayHeadline(db, season, 101);
  expect(
    db.prepare("SELECT count(*) n FROM headlines WHERE kind IN ('halfway','halfwayTie')").get()?.n,
  ).toBe(1);
  games.slice(half, -1).forEach(finish);
  clinchHeadlines(db, season, 102);
  const before = Number(
    db.prepare("SELECT count(*) n FROM headlines WHERE kind IN ('division','playoffClinch')").get()
      ?.n,
  );
  expect(before).toBeGreaterThan(0);
  clinchHeadlines(db, season, 103);
  expect(
    db.prepare("SELECT count(*) n FROM headlines WHERE kind IN ('division','playoffClinch')").get()
      ?.n,
  ).toBe(before);
});

it('waits for completed games before declaring a halfway leader or a guaranteed berth', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 33, preset: 'short' });
  const season = String(db.prepare('SELECT id FROM seasons LIMIT 1').get()!.id);
  halfwayHeadline(db, season, Date.now());
  clinchHeadlines(db, season, Date.now());
  expect(
    db
      .prepare(
        "SELECT count(*) n FROM headlines WHERE kind IN ('halfway','halfwayTie','playoffClinch','division')",
      )
      .get()?.n,
  ).toBe(0);
});
