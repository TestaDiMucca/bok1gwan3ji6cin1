import { expect, it } from 'vitest';
import { onBasePercentage } from '#helpers/statistics/stat-rates';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { divisionStandings, readPlayerStats } from './stats-repository.ts';

it('aggregates intentional walks only with complete batting coverage', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 123, preset: 'short' });
  const team = String(
    db.prepare('SELECT home_team_id FROM scheduled_games LIMIT 1').get()?.home_team_id,
  );
  const ids = db
    .prepare('SELECT id FROM scheduled_games WHERE home_team_id=? ORDER BY slate LIMIT 2')
    .all(team)
    .map(({ id }) => String(id));
  const player = String(
    db
      .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='batter' ORDER BY slot LIMIT 1")
      .get(team)?.id,
  );
  const run = db.prepare(
    "INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?,?,'{}',0,'final',9,'home',0,0,0,0,0,0)",
  );
  const result = db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter,detail_retained) VALUES (?,0,?,'{}',0)",
  );
  const write = (index: number, detail: object) => {
    run.run(ids[index], JSON.stringify({ engine: 8 }));
    result.run(
      ids[index],
      JSON.stringify({
        home: {
          batting: [
            {
              playerId: player,
              atBats: 0,
              hits: 0,
              runs: 0,
              runsBattedIn: 0,
              walks: 1,
              strikeouts: 0,
            },
          ],
          details: { batting: { [player]: detail } },
        },
      }),
    );
  };
  write(0, { intentionalWalks: 1 });
  expect(readPlayerStats(db, 'continental-1', player)[0].batting?.intentionalWalks).toBe(1);
  write(1, {});
  expect(readPlayerStats(db, 'continental-1', player)[0].batting?.intentionalWalks).toBeNull();
});

it('sums incident pitching stats only when every game has coverage', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 123, preset: 'short' });
  const team = String(
    db.prepare('SELECT home_team_id FROM scheduled_games LIMIT 1').get()?.home_team_id,
  );
  const ids = db
    .prepare('SELECT id FROM scheduled_games WHERE home_team_id=? ORDER BY slate LIMIT 2')
    .all(team)
    .map(({ id }) => String(id));
  const player = String(
    db
      .prepare(
        "SELECT id FROM club_roster WHERE team_id=? AND role='pitcher' ORDER BY slot LIMIT 1",
      )
      .get(team)?.id,
  );
  const pitch = {
    playerId: player,
    started: true,
    outs: 3,
    hits: 0,
    runs: 0,
    walks: 0,
    strikeouts: 1,
    pitches: 12,
    details: { earnedRuns: 0, hitBatters: 0, wildPitches: 2, balks: 1, pickoffs: 1 },
  };
  const run = db.prepare(
    "INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?,?,'{}',0,'final',9,'home',0,0,0,0,0,0)",
  );
  const result = db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter,detail_retained) VALUES (?,0,?,'{}',0)",
  );
  const write = (index: number, version: number) => {
    run.run(ids[index], JSON.stringify({ engine: 7 }));
    result.run(
      ids[index],
      JSON.stringify({
        home: { batting: [], pitchingAppearances: [pitch], details: { scoringVersion: version } },
      }),
    );
  };
  write(0, 4);
  expect(readPlayerStats(db, 'continental-1', player)[0].pitching).toMatchObject({
    wildPitches: 2,
    balks: 1,
    pickoffs: 1,
  });
  write(1, 3);
  expect(readPlayerStats(db, 'continental-1', player)[0].pitching).toMatchObject({
    wildPitches: null,
    balks: null,
    pickoffs: null,
  });
});

it('orders clubs by games behind when they have played different numbers of games', () => {
  const early = [
    { teamId: 'a', wins: 1, losses: 0 },
    { teamId: 'b', wins: 2, losses: 0 },
    { teamId: 'c', wins: 1, losses: 1 },
    { teamId: 'd', wins: 0, losses: 2 },
    { teamId: 'e', wins: 0, losses: 1 },
  ];
  const clubs = early.map(({ teamId }) => ({
    id: teamId,
    name: teamId,
    location: teamId,
    abbreviation: teamId,
  }));
  const results = new Map(
    early.map((record) => [record.teamId, { ...record, runsFor: 0, runsAgainst: 0 }]),
  );
  const [division] = divisionStandings([{ id: 'south', name: 'South', teams: clubs }], results);
  expect(division.clubs.map(({ team, gamesBack }) => [team.id, gamesBack])).toEqual([
    ['b', 0],
    ['a', 0.5],
    ['c', 1],
    ['e', 1.5],
    ['d', 2],
  ]);
});

it('aggregates retained box credits and keeps rates unknown when historical inputs are incomplete', () => {
  const database = openLeagueDatabase();
  try {
    initializeLeague(database, { seed: 2000, preset: 'short' });
    const seasonId = 'continental-1';
    const team = String(
      database.prepare('SELECT home_team_id FROM scheduled_games LIMIT 1').get()?.home_team_id,
    );
    const ids = database
      .prepare('SELECT id FROM scheduled_games WHERE home_team_id = ? ORDER BY slate LIMIT 2')
      .all(team)
      .map(({ id }) => String(id));
    const player = database.prepare(
      'SELECT id FROM club_roster WHERE team_id = ? AND role = ? ORDER BY slot LIMIT 1',
    );
    const batter = String(player.get(team, 'batter')?.id);
    const pitcher = String(player.get(team, 'pitcher')?.id);
    const pitching = { outs: 24, hits: 3, runs: 2, walks: 1, strikeouts: 7, pitches: 81 };
    const batting = [
      { playerId: batter, atBats: 3, hits: 1, runs: 1, runsBattedIn: 1, walks: 1, strikeouts: 1 },
    ];
    const writeRun = database.prepare(`
      INSERT INTO league_game_runs (game_id, inputs, snapshot, cursor, status, inning, batting,
        away_runs, home_runs, away_hits, home_hits, away_errors, home_errors)
      VALUES (?, ?, '{}', 0, 'final', 9, 'home', 2, 3, 3, 3, 0, 0)
    `);
    const writeBox = database.prepare(`
      INSERT INTO league_game_results (game_id, completed_at, box_score, home_runs_by_batter, detail_retained)
      VALUES (?, 0, ?, '{}', 0)
    `);
    const persist = (index: number, engine: number, details: unknown) => {
      const fixture = { home: { startingPitcher: { id: pitcher } } };
      writeRun.run(ids[index], JSON.stringify({ engine, fixture }));
      const hitters = engine === 4 ? [...batting, { ...batting[0], playerId: pitcher }] : batting;
      writeBox.run(ids[index], JSON.stringify({ home: { batting: hitters, pitching, details } }));
    };

    persist(0, 2, { batting: { [batter]: { totalBases: 2 } } });
    const [legacy] = readPlayerStats(database, seasonId, batter);
    expect(legacy.batting).toMatchObject({
      plateAppearances: 4,
      hitByPitch: 0,
      sacrificeFlies: 0,
      groundedIntoDoublePlay: null,
    });
    expect(onBasePercentage(legacy.batting!)).toBe(0.5);
    expect(legacy.traits).toMatchObject({
      speed: expect.any(Number),
      riskAppetite: expect.any(Number),
    });

    const pitcherHitting = {
      totalBases: 1,
      plateAppearances: 4,
      hitByPitch: 0,
      sacrificeBunts: 0,
      sacrificeFlies: 0,
      groundedIntoDoublePlay: 0,
      stolenBases: 0,
      caughtStealing: 0,
    };
    persist(1, 4, {
      scoringVersion: 2,
      pitching: { earnedRuns: 1, hitBatters: 1 },
      batting: {
        [batter]: {
          totalBases: 2,
          plateAppearances: 7,
          hitByPitch: 1,
          sacrificeBunts: 1,
          sacrificeFlies: 1,
          groundedIntoDoublePlay: 1,
          stolenBases: 2,
          caughtStealing: 1,
        },
        [pitcher]: pitcherHitting,
      },
    });
    const [mixed] = readPlayerStats(database, seasonId, batter);
    expect(mixed.batting).toMatchObject({
      plateAppearances: 11,
      hitByPitch: 1,
      sacrificeBunts: 1,
      sacrificeFlies: 1,
      totalBases: 4,
      stolenBases: null,
    });
    expect(onBasePercentage(mixed.batting!)).toBe(0.5);
    expect(readPlayerStats(database, seasonId, pitcher)[0]).toMatchObject({
      id: pitcher,
      position: 'P',
      batting: { games: 1, plateAppearances: 4, hits: 1 },
      pitching: { earnedRuns: 3, hitBatters: 1, starts: 2 },
    });
    expect(readPlayerStats(database, seasonId).find(({ id }) => id === batter)).not.toHaveProperty(
      'traits',
    );

    database.prepare("UPDATE scheduled_games SET phase = 'postseason' WHERE id = ?").run(ids[0]);
    expect(readPlayerStats(database, seasonId, batter)[0].batting).toMatchObject({
      plateAppearances: 7,
      groundedIntoDoublePlay: 1,
      stolenBases: 2,
      caughtStealing: 1,
    });
    expect(readPlayerStats(database, seasonId, pitcher)[0].pitching).toMatchObject({
      earnedRuns: 1,
      hitBatters: 1,
      outs: 24,
    });
    database
      .prepare("UPDATE players SET player = json_remove(player, '$.traits') WHERE id = ?")
      .run(batter);
    expect(readPlayerStats(database, seasonId, batter)[0]).not.toHaveProperty('traits');
  } finally {
    database.close();
  }
});
