import { expect, it } from 'vitest';
import { inTransaction, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { readDebut, readPlayerCard, readPlayerDirectory, readWorldPlayer } from './directory.ts';
import { playerDebutSchema } from '#server/infrastructure/storage/schema/player-debut-schema';
import { placeOnInjuredList } from '#server/baseball/league/workload/injured-list';
import {
  ensureDefaultFarm,
  provisionPendingDefaultFarms,
} from '#server/baseball/farms/provisioning/default-farms';
import { applyFarmDailyWrite } from '#server/baseball/farms/daily/repository';
import { refreshPlayerDirectoryKeys } from '#server/baseball/players/directory-index';

it('filters public players by gender and treats legacy missing values as male', () => {
  using db = openLeagueDatabase();
  const insert = db.prepare(
    "INSERT INTO players(id,role,player,public_known) VALUES(?,'batter',?,1)",
  );
  for (const [id, gender] of [
    ['female', 'F'],
    ['male', 'M'],
    ['legacy', undefined],
  ]) {
    const profile = { id, name: id, gender, position: 'SS' };
    insert.run(id!, JSON.stringify(profile));
    refreshPlayerDirectoryKeys(db, id!, 'batter', profile);
  }
  const ids = (gender: 'M' | 'F') =>
    readPlayerDirectory(db, 'all', 1, false, { gender, position: 'SS' }).entries.map(
      ({ id }) => id,
    );
  expect(ids('F')).toEqual(['female']);
  expect(ids('M').sort()).toEqual(['legacy', 'male']);
});

it('filters public players by primary or secondary position and displayed parent affiliation', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const parent = 'north-1';
  inTransaction(db, () => ensureDefaultFarm(db, parent, Date.now()));
  const league = String(
    db
      .prepare(
        `SELECT l.id FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE t.id=?`,
      )
      .get(parent)!.id,
  );
  const tier = String(
    db.prepare('SELECT classification FROM leagues WHERE id=?').get(league)!.classification,
  );
  const farm = String(
    db.prepare('SELECT farm_team_id FROM club_farm_links WHERE parent_team_id=?').get(parent)!
      .farm_team_id,
  );
  const insert = db.prepare(
    "INSERT INTO players(id,role,player,public_known) VALUES(?,'batter',?,?)",
  );
  const membership = db.prepare(
    "INSERT INTO player_memberships(player_id,team_id,role,slot) VALUES(?,?,'batter',?)",
  );
  insert.run(
    'filter-farm',
    JSON.stringify({
      id: 'filter-farm',
      name: 'Filter Farm',
      position: 'SS',
      secondaryPositions: ['CF'],
      twoWay: { role: 'pitcher' },
    }),
    1,
  );
  membership.run('filter-farm', farm, 100);
  insert.run(
    'filter-hidden',
    JSON.stringify({ id: 'filter-hidden', name: 'Filter Hidden', position: 'CF' }),
    0,
  );
  membership.run('filter-hidden', farm, 101);
  const filters = { tier: tier as 'sun' | 'earth' | 'moon', league, team: parent };
  for (const position of ['SS', 'CF', 'OF', 'P'] as const) {
    const entries = readPlayerDirectory(db, 'all', 1, false, { ...filters, position }).entries;
    expect(entries.some(({ id }) => id === 'filter-farm')).toBe(true);
    expect(entries.some(({ id }) => id === 'filter-hidden')).toBe(false);
    expect(entries.find(({ id }) => id === 'filter-farm')?.team?.id).toBe(parent);
  }
  expect(
    readPlayerDirectory(db, 'all', 1, false, {
      ...filters,
      team: 'north-2',
      position: 'CF',
    }).entries.some(({ id }) => id === 'filter-farm'),
  ).toBe(false);
  expect(
    readPlayerDirectory(db, 'all', 1, false, { position: 'C', team: parent }).entries.some(
      ({ id }) => id === 'filter-farm',
    ),
  ).toBe(false);
});

it('browses signed, unsigned and retired people by surname with stable paginated world links', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const signed = String(db.prepare('SELECT id FROM players ORDER BY id LIMIT 1').get()!.id);
  db.prepare('UPDATE players SET public_known=1 WHERE id=?').run(signed);
  db.prepare(
    "UPDATE players SET player=json_set(player,'$.name','Zoe Zephyr','$.firstName','Zoe','$.lastName','Zephyr') WHERE id=?",
  ).run(signed);
  refreshPlayerDirectoryKeys(
    db,
    signed,
    'batter',
    JSON.parse(String(db.prepare('SELECT player FROM players WHERE id=?').get(signed)!.player)),
  );
  const insert = db.prepare(
    "INSERT INTO players(id,role,player,retired,public_known) VALUES(?,'batter',?,?,1)",
  );
  for (let i = 0; i < 51; i++)
    insert.run(
      `world-${i}`,
      JSON.stringify({
        id: `world-${i}`,
        name: `First Alpha ${i}`,
        lastName: `Alpha ${i}`,
        position: 'SS',
        secondaryPositions: ['2B'],
        twoWay: { role: 'pitcher' },
        traits: { strength: 0.7 },
      }),
      i === 0 ? 1 : 0,
    );
  insert.run(
    'korean',
    JSON.stringify({
      id: 'korean',
      name: '김 민수',
      firstName: '민수',
      lastName: '김',
      position: 'C',
    }),
    0,
  );
  refreshPlayerDirectoryKeys(
    db,
    'korean',
    'batter',
    JSON.parse(String(db.prepare('SELECT player FROM players WHERE id=?').get('korean')!.player)),
  );
  const first = readPlayerDirectory(db, 'A', 1);
  expect(first.entries).toHaveLength(48);
  expect(first.hasNext).toBe(true);
  expect(first.entries.some(({ id }) => id === 'world-0')).toBe(true);
  const second = readPlayerDirectory(db, 'A', 2);
  expect(second.entries.length).toBeGreaterThan(0);
  expect(second.entries.some(({ id }) => first.entries.some((player) => player.id === id))).toBe(
    false,
  );
  expect(
    readPlayerDirectory(db, 'Z', 1)
      .entries.flat()
      .some(({ id }) => id === signed),
  ).toBe(true);
  const unsigned = readPlayerDirectory(db, 'A', 1, true).entries;
  expect(unsigned.some(({ id }) => id === signed)).toBe(false);
  expect(unsigned.some(({ id }) => id.startsWith('world-'))).toBe(true);
  const allFirst = readPlayerDirectory(db, 'all', 1);
  const allSecond = readPlayerDirectory(db, 'all', 2);
  expect(allFirst).toMatchObject({ letter: 'all', entries: expect.any(Array), hasNext: true });
  expect(allFirst.entries).toHaveLength(48);
  expect(
    allSecond.entries.some(({ id }) => allFirst.entries.some((player) => player.id === id)),
  ).toBe(false);
  expect(readPlayerDirectory(db, 'K', 1).entries).toContainEqual(
    expect.objectContaining({ id: 'korean', name: 'Kim Minsu' }),
  );
  expect(readPlayerCard(db, signed)?.team).toMatchObject({
    id: expect.any(String),
    league: { id: 'continental', name: expect.any(String) },
  });
  expect(readPlayerCard(db, 'world-0')).toMatchObject({
    retired: true,
    positions: ['SS', '2B', 'P'],
  });
  expect(readWorldPlayer(db, 'world-1')).toMatchObject({
    id: 'world-1',
    traits: { strength: 0.7 },
    biography: {},
  });
  expect(readWorldPlayer(db, 'missing')).toBeUndefined();
});

it('includes current injured-list status in player directory and card data', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const id = 'north-1-b1';
  placeOnInjuredList(db, id, 3);
  expect(readPlayerCard(db, id)?.onInjuredList).toBe(true);
  expect(readWorldPlayer(db, id)?.onInjuredList).toBe(true);
  const entries = Array.from(
    { length: 10 },
    (_, index) => readPlayerDirectory(db, 'all', index + 1).entries,
  ).flat();
  expect(entries.find((player) => player.id === id)?.onInjuredList).toBe(true);
});

it('keeps a known demotee on the public parent link and shows private farm totals separately', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 72, preset: 'short' });
  const initializeAt = Date.parse('2026-06-01T00:00:00Z');
  const now = Date.parse('2026-06-01T19:01:00Z');
  inTransaction(db, () => {
    ensureDefaultFarm(db, 'north-1', now);
    ensureDefaultFarm(db, 'north-2', now);
    let provisioning = 1;
    while (provisioning > 0)
      provisioning = provisionPendingDefaultFarms(db, { farmLimit: 1, playerBatchSize: 25, now });
    applyFarmDailyWrite(db, { kind: 'initialize', now: initializeAt, timeZone: 'UTC' });
    applyFarmDailyWrite(db, { kind: 'claim', now });
    while (
      db.prepare("SELECT status FROM farm_days WHERE local_date='2026-06-01'").get()?.status ===
      'preparing'
    )
      applyFarmDailyWrite(db, { kind: 'prepare', now });
  });
  const farmId = 'farm:north-1';
  const playerId = String(
    db
      .prepare(
        'SELECT player_id FROM player_memberships WHERE team_id=? AND ended_at IS NULL LIMIT 1',
      )
      .get(farmId)!.player_id,
  );
  db.prepare('UPDATE players SET public_known=1 WHERE id=?').run(playerId);
  const farmSeason = db
    .prepare(
      `SELECT s.id FROM seasons s JOIN leagues l ON l.id=s.league_id
     WHERE l.competition_kind='farm' AND l.classification='earth' AND s.number=2026`,
    )
    .get()?.id;
  if (typeof farmSeason !== 'string')
    throw new Error(
      `Expected a farm-period season. ${JSON.stringify({
        farms: db.prepare('SELECT parent_team_id,status FROM farm_provisioning').all(),
        days: db.prepare('SELECT local_date,status,blocked_reason FROM farm_days').all(),
        seasons: db
          .prepare("SELECT id,classification FROM seasons WHERE id LIKE 'farm-period:%'")
          .all(),
      })}`,
    );
  db.prepare(
    `INSERT INTO stats_player_totals(
       season_id,phase,team_id,player_id,batting,pitching,batting_missing,pitching_missing
     ) VALUES(?,'regular',?,?,?,'{}','{}','{}')`,
  ).run(farmSeason, farmId, playerId, JSON.stringify({ g: 2, pa: 8, ab: 7, h: 3, hr: 1 }));
  const player = readWorldPlayer(db, playerId);
  expect(player?.team).toMatchObject({
    id: 'north-1',
    name: expect.any(String),
    assignmentStatus: 'farm',
  });
  expect(player?.career?.farm?.seasons).toMatchObject([
    {
      farmTier: 'earth',
      season: { number: 2026 },
      team: { id: 'north-1', abbreviation: expect.stringMatching(/-F$/) },
      batting: { games: 2, plateAppearances: 8, hits: 3, homeRuns: 1 },
    },
  ]);
  expect(JSON.stringify(player?.team)).not.toContain(farmId);
  expect(JSON.stringify(player?.career?.farm)).not.toContain(farmId);
});

it('records only evidenced Sun game appearances and keeps the earliest debut', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const games = db
    .prepare('SELECT id,home_team_id AS team FROM scheduled_games ORDER BY slate,slot LIMIT 2')
    .all();
  const team = String(games[0].team);
  const players = db
    .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='batter' ORDER BY slot LIMIT 3")
    .all(team)
    .map(({ id }) => String(id));
  const [batter, unused, runner] = players;
  const insertRun = db.prepare(
    "INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?,'{}','{}',0,'final',1,'home',0,0,0,0,0,0)",
  );
  const insertResult = db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter,counts_stats) VALUES (?,?,?,'{}',?)",
  );
  const box = {
    home: {
      batting: [
        { playerId: batter, walks: 1 },
        { playerId: unused, walks: 0, atBats: 0, runs: 0 },
      ],
      battingOrder: [{ playerId: runner, roles: ['PR'] }],
    },
  };
  insertRun.run(games[0].id);
  const incomplete = String(
    db
      .prepare(
        "SELECT id FROM club_roster WHERE team_id=? AND role='batter' ORDER BY slot LIMIT 1 OFFSET 3",
      )
      .get(team)!.id,
  );
  db.prepare('INSERT INTO league_game_events(game_id,sequence,event) VALUES (?,1,?)').run(
    games[0].id,
    JSON.stringify({ batting: 'home', batterId: incomplete, pitch: { outcome: 'ball' } }),
  );
  insertResult.run(games[0].id, 10, JSON.stringify(box), 1);
  expect(readDebut(db, batter)).toMatchObject({ team: { id: team }, season: { number: 1 } });
  expect(readDebut(db, runner)).toMatchObject({ team: { id: team } });
  expect(readDebut(db, unused)).toBeUndefined();
  expect(readDebut(db, incomplete)).toMatchObject({ team: { id: team } });
  expect(db.prepare('SELECT count(*) AS n FROM player_sun_debuts').get()?.n).toBe(3);
});

it('does not create debuts for lower divisions or games that do not count', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const game = db.prepare('SELECT id,home_team_id AS team FROM scheduled_games LIMIT 1').get()!;
  const player = String(
    db
      .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='batter' LIMIT 1")
      .get(game.team)!.id,
  );
  db.prepare(
    "INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?,'{}','{}',0,'final',1,'home',0,0,0,0,0,0)",
  ).run(game.id);
  const box = JSON.stringify({ home: { fielding: [{ playerId: player }] } });
  db.prepare("UPDATE seasons SET classification='earth'").run();
  db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter,counts_stats) VALUES (?,0,?,'{}',1)",
  ).run(game.id, box);
  expect(readDebut(db, player)).toBeUndefined();
  db.prepare('DELETE FROM league_game_results WHERE game_id=?').run(game.id);
  db.prepare("UPDATE seasons SET classification='sun'").run();
  db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter,counts_stats) VALUES (?,0,?,'{}',0)",
  ).run(game.id, box);
  expect(readDebut(db, player)).toBeUndefined();
});

it('keeps the earlier scheduled game when results arrive out of order', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const first = db
    .prepare('SELECT id,home_team_id AS team FROM scheduled_games ORDER BY slate,slot LIMIT 1')
    .get()!;
  const games = db
    .prepare('SELECT id FROM scheduled_games WHERE home_team_id=? ORDER BY slate LIMIT 2')
    .all(first.team);
  const player = String(
    db
      .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='batter' LIMIT 1")
      .get(first.team)!.id,
  );
  const run = db.prepare(
    "INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?,'{}','{}',0,'final',1,'home',0,0,0,0,0,0)",
  );
  const result = db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES (?,0,?,'{}')",
  );
  const box = JSON.stringify({ home: { fielding: [{ playerId: player, outs: 0 }] } });
  for (const game of [...games].reverse()) {
    run.run(game.id);
    result.run(game.id, box);
  }
  expect(
    db.prepare('SELECT game_id FROM player_sun_debuts WHERE player_id=?').get(player)?.game_id,
  ).toBe(games[0].id);
});

it('uses each interleague side’s classification and backfills evidenced historic games', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  initializeLeague(db, { seed: 72, preset: 'short', league: 'coastal' });
  const game = db
    .prepare(
      'SELECT id,home_team_id AS team FROM scheduled_games WHERE season_id=? ORDER BY slate LIMIT 1',
    )
    .get('continental-1')!;
  const awayTeam = String(
    db.prepare("SELECT id FROM teams WHERE id LIKE 'coastal-%' LIMIT 1").get()?.id ??
      db
        .prepare("SELECT c.team_id AS id FROM season_clubs c WHERE c.season_id='coastal-1' LIMIT 1")
        .get()!.id,
  );
  const homePlayer = String(
    db
      .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='batter' LIMIT 1")
      .get(game.team)!.id,
  );
  const awayPlayer = String(
    db
      .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='pitcher' LIMIT 1")
      .get(awayTeam)!.id,
  );
  db.prepare("UPDATE seasons SET classification='earth' WHERE id='coastal-1'").run();
  db.prepare("UPDATE scheduled_games SET away_team_id=?,away_season_id='coastal-1' WHERE id=?").run(
    awayTeam,
    game.id,
  );
  db.prepare(
    "INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES (?,'{}','{}',0,'final',1,'home',0,0,0,0,0,0)",
  ).run(game.id);
  const box = JSON.stringify({
    home: { fielding: [{ playerId: homePlayer, outs: 0 }] },
    away: { pitchingAppearances: [{ playerId: awayPlayer, pitches: 1, outs: 0 }] },
  });
  db.exec('DROP TRIGGER record_sun_debut; DROP TABLE player_sun_debuts');
  db.prepare(
    "INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter) VALUES (?,0,?,'{}')",
  ).run(game.id, box);
  db.exec(playerDebutSchema);
  expect(readDebut(db, homePlayer)).toMatchObject({ team: { id: game.team } });
  expect(readDebut(db, awayPlayer)).toBeUndefined();
});
