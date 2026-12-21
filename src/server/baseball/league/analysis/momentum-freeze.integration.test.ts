import { expect, it } from 'vitest';
import { gamePlayers } from '#helpers/game-players';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { resultWrite, startGameWrite } from '#server/baseball/league/history/game-checkpoints';
import { initializeLeague, readSeason, readTeamRoster } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createScorecard } from '#simulation/scoring/score-game';
import { freezeGame } from './freeze-game.ts';

it('freezes committed player history at the injected clock and ignores later result edits', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const season = readSeason(db)!;
  const previous = db
    .prepare(
      `SELECT id,slate,season_id AS seasonId,away_season_id AS awaySeasonId,
              home_team_id AS homeId,away_team_id AS awayId,scheduled_at AS scheduledAt,phase
       FROM scheduled_games ORDER BY slate,slot LIMIT 1`,
    )
    .get()!;
  const current = db
    .prepare(
      `SELECT id,slate,season_id AS seasonId,away_season_id AS awaySeasonId,
              home_team_id AS homeId,away_team_id AS awayId,scheduled_at AS scheduledAt,phase
       FROM scheduled_games WHERE slate>? AND (home_team_id=? OR away_team_id=?)
       ORDER BY slate,slot LIMIT 1`,
    )
    .get(previous.slate!, previous.awayId!, previous.awayId!)!;
  const clubId = String(previous.awayId);
  const playerId = readTeamRoster(db, clubId)!.lineup[0].id;
  db.prepare("UPDATE players SET player=json_set(player,'$.quirks',json(?)) WHERE id=?").run(
    JSON.stringify([{ key: 'momentum', strength: 1 }]),
    playerId,
  );
  const seasons = new Map([[season.id, season]]);
  const switches = { modifiers: false, quirks: true };
  const freeze = (row: typeof previous, at: number) =>
    freezeGame(
      db,
      seasons,
      row as unknown as Parameters<typeof freezeGame>[2],
      Number(row.slate),
      'standard-v16',
      switches,
      at,
    );
  const prior = freeze(previous, 99);
  const snapshot = createPlayback(prior).snapshot();
  if (snapshot.status !== 'playing') throw new Error('Expected a playable fixture.');
  const start = startGameWrite(String(previous.id), prior, snapshot);
  db.prepare(start.sql).run(...start.values);
  const box = createScorecard(prior.fixture, 5).boxScore();
  const hitter = {
    playerId,
    atBats: 1,
    hits: 1,
    runs: 0,
    runsBattedIn: 0,
    walks: 0,
    strikeouts: 0,
  };
  const result = {
    ...box,
    away: {
      ...box.away,
      batting: [...box.away.batting.filter((line) => line.playerId !== playerId), hitter],
    },
    plays: [],
  };
  const final = resultWrite(String(previous.id), result, 100);
  db.prepare(final.sql).run(...final.values);

  const playerIn = (frozen: ReturnType<typeof freeze>) =>
    gamePlayers(frozen.fixture[frozen.fixture.away.id === clubId ? 'away' : 'home']).find(
      ({ id }) => id === playerId,
    )!;
  expect(playerIn(freeze(current, 99)).momentum).toBeUndefined();
  const frozen = freeze(current, 200);
  expect(playerIn(frozen).momentum).toMatchObject({
    gameId: String(previous.id),
    battingHit: true,
  });
  const saved = JSON.stringify(frozen);
  const edited = {
    ...result.away,
    batting: result.away.batting.map((line) =>
      line.playerId === playerId ? { ...line, hits: 0 } : line,
    ),
  };
  db.prepare('UPDATE league_game_results SET box_score=? WHERE game_id=?').run(
    JSON.stringify({ away: edited, home: result.home }),
    previous.id!,
  );
  expect(JSON.stringify(frozen)).toBe(saved);
  expect(playerIn(freeze(current, 200)).momentum?.battingHit).toBe(false);
  const restored = createPlayback(JSON.parse(saved)).snapshot();
  const restoredClub = restored.away.id === clubId ? restored.away : restored.home;
  expect(gamePlayers(restoredClub).find(({ id }) => id === playerId)?.momentum?.battingHit).toBe(
    true,
  );
});
