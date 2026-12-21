import type { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { inTransaction, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readTeamRoster } from '#server/baseball/league/repository';
import { exhibitionFixture } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { offseasonSnapshotSchema } from '#server/infrastructure/storage/schema/offseason/snapshot-schema';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { recentPitching } from '#server/baseball/league/workload/recent-pitching';
import { recentLineupWorkload } from '#server/baseball/league/workload/lineup-workload';
import { readRotationWorkload, canStart } from '#server/baseball/league/workload/rotation-workload';
import {
  playerWorkloadHistory,
  rebasePlayerWorkload,
  resetClubSeasonWorkload,
} from './player-history.ts';

function setup() {
  const db = openLeagueDatabase();
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='player_workload_carry'").get())
    db.exec(offseasonSnapshotSchema);
  initializeLeague(db, { seed: 24, preset: 'short' });
  initializeLeague(db, { seed: 25, preset: 'short', league: 'coastal' });
  return db;
}

function final(db: DatabaseSync, clubId: string, index: number, pitches = 60) {
  const game = db
    .prepare(
      `SELECT * FROM scheduled_games WHERE (away_team_id=? OR home_team_id=?)
    ORDER BY slate,slot LIMIT 1 OFFSET ?`,
    )
    .get(clubId, clubId, index)!;
  const side = game.home_team_id === clubId ? 'home' : 'away';
  const away = readTeamRoster(db, String(game.away_team_id))!;
  const home = readTeamRoster(db, String(game.home_team_id))!;
  const fixture = {
    ...exhibitionFixture,
    away: { ...away.team, lineup: away.lineup, startingPitcher: away.rotation[0] },
    home: { ...home.team, lineup: home.lineup, startingPitcher: home.rotation[0] },
  };
  const box = createScorecard(fixture, 4).boxScore();
  const own = box[side];
  const pitcher = fixture[side].startingPitcher.id;
  const catcher = fixture[side].lineup.find((player) => player.position === 'C')!.id;
  const updated = {
    ...own,
    pitching: { ...own.pitching, pitches, outs: 9 },
    pitchingAppearances: own.pitchingAppearances!.map((line) => ({ ...line, pitches, outs: 9 })),
    fielding: [
      {
        playerId: catcher,
        position: 'C' as const,
        games: 1,
        starts: 1,
        outs: 27,
        putouts: 0,
        assists: 0,
        errors: 0,
        doublePlays: 0,
      },
    ],
  };
  const boxes = { ...box, [side]: updated };
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,?,?,0,'final',9,'home',0,0,0,0,0,0)`,
  ).run(
    game.id,
    JSON.stringify({ fixture, engine: 8 }),
    JSON.stringify({ result: { ...boxes, plays: [] } }),
  );
  db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES(?,?,?,'{}')",
  ).run(game.id, index + 1, JSON.stringify(boxes));
  return { pitcher, catcher, game, fixture };
}

function move(
  db: DatabaseSync,
  id: string,
  team: string | null,
  role: 'batter' | 'pitcher',
  slot: number,
) {
  rebasePlayerWorkload(db, id, team);
  db.prepare('UPDATE player_memberships SET ended_at=1 WHERE player_id=? AND ended_at IS NULL').run(
    id,
  );
  if (team)
    db.prepare('INSERT INTO player_memberships(player_id,team_id,role,slot) VALUES(?,?,?,?)').run(
      id,
      team,
      role,
      slot,
    );
}

it('resets current assignments at a season boundary without clearing other clubs or history', () => {
  using db = setup();
  const { pitcher, catcher } = final(db, 'north-1', 0, 90);
  const other = final(db, 'south-1', 1, 80);
  expect(recentPitching(db, 'north-1').get(pitcher)).toBe(90);
  const before = db.prepare('SELECT count(*) AS n FROM league_game_results').get()!.n;
  expect(() =>
    inTransaction(db, () => {
      resetClubSeasonWorkload(db, 'north-1');
      throw new Error('rollback');
    }),
  ).toThrow('rollback');
  expect(recentPitching(db, 'north-1').get(pitcher)).toBe(90);
  inTransaction(db, () => resetClubSeasonWorkload(db, 'north-1'));
  expect(playerWorkloadHistory(db, pitcher, 'north-1')).toEqual([]);
  expect(recentPitching(db, 'north-1').get(pitcher)).toBe(0);
  expect(
    canStart(
      pitcher,
      readRotationWorkload(db, 'north-1', 'continental-1', standardV8.lineup.rotation),
    ),
  ).toBe(true);
  expect(
    recentLineupWorkload(db, 'north-1', 'continental-1').recent.get(catcher)
      ?.consecutiveCatcherStarts ?? 0,
  ).toBe(0);
  expect(recentPitching(db, 'south-1').get(other.pitcher)).toBe(80);
  expect(db.prepare('SELECT count(*) AS n FROM league_game_results').get()!.n).toBe(before);
  const next = final(db, 'north-1', 2, 40);
  expect(playerWorkloadHistory(db, pitcher, 'north-1')).toHaveLength(1);
  expect(recentPitching(db, 'north-1').get(next.pitcher)).toBe(40);
});

it('keeps pitcher use across release and cross-class signing, then ages it with receiving-club games', () => {
  using db = setup();
  const source = String(
    db.prepare("SELECT id FROM teams WHERE id LIKE 'north-%' ORDER BY id LIMIT 1").get()!.id,
  );
  const receiver = String(
    db
      .prepare(
        "SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal' ORDER BY t.id LIMIT 1",
      )
      .get()!.id,
  );
  const { pitcher } = final(db, source, 0);
  db.prepare(
    'UPDATE scheduled_games SET scheduled_at=1000 WHERE home_team_id=? OR away_team_id=?',
  ).run(source, source);
  expect(recentPitching(db, source).get(pitcher)).toBe(60);
  move(db, pitcher, null, 'pitcher', 20);
  const unsigned = JSON.parse(
    String(
      db.prepare('SELECT history FROM player_workload_carry WHERE player_id=?').get(pitcher)!
        .history,
    ),
  );
  final(db, receiver, 0, 0);
  move(db, pitcher, receiver, 'pitcher', 20);
  expect(recentPitching(db, receiver).get(pitcher)).toBe(60);
  expect(playerWorkloadHistory(db, pitcher, receiver)).toEqual(unsigned);
  const policy = standardV8.lineup.rotation;
  expect(canStart(pitcher, readRotationWorkload(db, receiver, 'coastal-1', policy))).toBe(false);
  expect(canStart(pitcher, readRotationWorkload(db, receiver, 'coastal-1', policy, 10 ** 12))).toBe(
    false,
  );
  for (let i = 1; i < policy.minimumStartGap; i++) final(db, receiver, i, 0);
  expect(recentPitching(db, receiver).get(pitcher)).toBe(0);
  expect(canStart(pitcher, readRotationWorkload(db, receiver, 'coastal-1', policy))).toBe(true);
});

it('preserves catcher starts and actual catching outs when a reserve transfers', () => {
  using db = setup();
  const source = String(
    db.prepare("SELECT id FROM teams WHERE id LIKE 'north-%' ORDER BY id LIMIT 1").get()!.id,
  );
  const receiver = String(
    db.prepare("SELECT id FROM teams WHERE id LIKE 'south-%' ORDER BY id LIMIT 1").get()!.id,
  );
  let catcher = '';
  for (let i = 0; i < 4; i++) catcher = final(db, source, i).catcher;
  const before = recentLineupWorkload(db, source, 'continental-1').recent.get(catcher);
  move(db, catcher, receiver, 'batter', 20);
  expect(recentLineupWorkload(db, receiver, 'continental-1').recent.get(catcher)).toEqual(before);
  expect(before).toMatchObject({ consecutiveCatcherStarts: 4, catcherOuts: 108 });
});

it('retains explicit box usage without a frozen card and keeps a missing-box game as neutral rest age', () => {
  using db = setup();
  const source = String(
    db.prepare("SELECT id FROM teams WHERE id LIKE 'north-%' ORDER BY id LIMIT 1").get()!.id,
  );
  const receiver = String(
    db.prepare("SELECT id FROM teams WHERE id LIKE 'south-%' ORDER BY id LIMIT 1").get()!.id,
  );
  const known = final(db, source, 0);
  const unknown = final(db, source, 1, 0);
  db.prepare("UPDATE league_game_runs SET inputs='{}' WHERE game_id=?").run(known.game.id);
  db.prepare("UPDATE league_game_results SET box_score='{}' WHERE game_id=?").run(unknown.game.id);
  const history = playerWorkloadHistory(db, known.pitcher, source);
  expect(history).toHaveLength(2);
  expect(history[0]).toMatchObject({ id: unknown.game.id, pitches: 0, started: false });
  expect(history[0].position).toBeUndefined();
  expect(history[1]).toMatchObject({ id: known.game.id, pitches: 60, started: true });
  expect(history[1].position).toBeUndefined();
  expect(playerWorkloadHistory(db, known.catcher, source)[1].catcherOuts).toBe(27);
  const unused = readTeamRoster(db, source)!.bench[0].id;
  expect(playerWorkloadHistory(db, unused, source)[1]).toMatchObject({
    pitches: 0,
    started: false,
    catcherOuts: 0,
  });
  move(db, known.pitcher, receiver, 'pitcher', 20);
  expect(recentPitching(db, receiver).get(known.pitcher)).toBe(60);
  expect(
    readRotationWorkload(db, receiver, 'continental-1', standardV8.lineup.rotation).outings.get(
      known.pitcher,
    ),
  ).toMatchObject({ gamesAgo: 2, started: true });
});
