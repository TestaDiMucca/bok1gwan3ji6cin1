import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { createStatsReader, readStatsCohort } from './reader.ts';
import { parseStatsQuery } from './query.ts';

function fixture() {
  const db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const teams = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id')
    .all('continental-1')
    .map((r) => String(r.team_id));
  for (const team of teams.slice(0, 2))
    db.prepare("INSERT INTO stats_team_totals VALUES(?,'regular',?,10,?,?,'{}','{}')").run(
      'continental-1',
      team,
      JSON.stringify({ g: 10, pa: 300, ab: 270, h: 90, hr: 20, tb: 140 }),
      JSON.stringify({ g: 10, outs: 270, er: 20, h: 70, bb: 20 }),
    );
  db.exec('UPDATE stats_progress SET ready=1');
  function player(
    id: string,
    team: string,
    batting: Record<string, number> = {},
    pitching: Record<string, number> = {},
    position = 'RF',
    missing = {},
  ) {
    db.prepare("INSERT OR IGNORE INTO players(id,role,player) VALUES(?,'batter',?)").run(
      id,
      JSON.stringify({ id, name: `Player ${id}`, position: 'SS', secondaryPositions: ['2B'] }),
    );
    db.prepare("INSERT INTO stats_player_totals VALUES(?,'regular',?,?,?,?,?,'{}')").run(
      'continental-1',
      team,
      id,
      JSON.stringify({ g: 1, ...batting }),
      JSON.stringify(pitching),
      JSON.stringify(missing),
    );
    db.prepare("INSERT INTO stats_positions VALUES(?,'regular',?,?,?)").run(
      'continental-1',
      team,
      id,
      position,
    );
  }
  return { db, teams, player, read: createStatsReader(db) };
}

it('derives fielding rates from matching exposure and keeps team games distinct', () => {
  const f = fixture();
  using db = f.db;
  const insert = db.prepare('INSERT INTO stats_fielding_totals VALUES(?,?,?,?,?,?)');
  const counts = {
    g: 2,
    fieldOuts: 54,
    po: 8,
    assists: 4,
    errors: 1,
    dp: 2,
    pb: 1,
    pbGames: 2,
    dpGames: 2,
    referenceGames: 2,
    opportunities: 4,
    recordedOuts: 3,
    expectedOuts: 2.5,
    catcherGames: 2,
    catcherSb: 3,
    catcherCs: 1,
  };
  for (const id of ['', 'catcher']) {
    for (const position of ['ALL', 'C'])
      insert.run('continental-1', 'regular', f.teams[0], id, position, JSON.stringify(counts));
  }
  const read = (fields: Record<string, string>) =>
    f.read(parseStatsQuery({ discipline: 'fielding', ...fields }));
  expect(read({ view: 'teams' }).rows[0].values).toMatchObject({
    g: 2,
    defOuts: 54,
    fpct: 12 / 13,
    oaa: 0.5,
    rf: 6,
    rf9: 6,
    catcherCsPct: 0.25,
  });
  expect(read({ positions: 'C', sort: 'oaa' }).rows[0].id).toBe('catcher');
  expect(read({ positions: 'SS' }).total).toBe(0);
  expect(() => parseStatsQuery({ discipline: 'fielding', positions: 'LF,RF' })).toThrow();
});
it('keeps all participant roles, filters actual positions, and combines transferred credits before paging', () => {
  const f = fixture();
  using db = f.db;
  f.player('alpha', f.teams[0], { hr: 2, h: 3, ab: 10, pa: 20, tb: 9 });
  f.player('alpha', f.teams[1], { hr: 3, h: 4, ab: 10, pa: 20, tb: 13 }, {}, 'CF');
  f.player('pitcher', f.teams[0], {}, { g: 1, so: 9, outs: 18 }, 'P');
  const hitting = createStatsReader(db)(parseStatsQuery({}));
  expect(hitting.rows.map((r) => r.id)).toEqual(['alpha', 'pitcher']);
  expect(hitting.rows[0].values).toMatchObject({ hr: 5, ab: 20 });
  expect(hitting.rows[0].affiliations).toHaveLength(2);
  expect(f.read(parseStatsQuery({ pool: 'qualified' })).rows.map((r) => r.id)).toEqual(['alpha']);
  expect(f.read(parseStatsQuery({ pool: 'qualified', team: f.teams[0] })).total).toBe(0);
  const pitching = f.read(parseStatsQuery({ discipline: 'pitching' }));
  expect(pitching.rows.map((r) => r.id).sort()).toEqual(['alpha', 'pitcher']);
  expect(f.read(parseStatsQuery({ positions: 'OF' })).rows.map((r) => r.id)).toEqual(['alpha']);
  expect(f.read(parseStatsQuery({ positions: 'SS' })).total).toBe(0);
  expect(f.read(parseStatsQuery({ positions: 'P,RF' })).total).toBe(2);
  expect(f.read(parseStatsQuery({ team: f.teams[0] })).rows[0].values.hr).toBe(2);
  expect(hitting.rows[0].kind === 'player' && hitting.rows[0].player.positions).toEqual([
    'SS',
    '2B',
  ]);
});
it('uses scoped qualification without auto-filtering rates and keeps missing values last in both directions', () => {
  const f = fixture();
  using db = f.db;
  f.player('qualified', f.teams[0], { pa: 31, ab: 25, h: 10, hr: 2 }, { outs: 30, er: 2 });
  f.player('short', f.teams[0], { pa: 1, ab: 1, h: 1, hr: 2 }, { outs: 2, er: 0 });
  f.player('unknown', f.teams[0], { pa: 32, ab: 20, h: 3, hr: 0 }, { outs: 40, er: 0 }, 'P', {
    hr: 1,
  });
  const reader = createStatsReader(db);
  const read = (fields: Record<string, string>) => reader(parseStatsQuery(fields));
  expect(read({ sort: 'avg' }).total).toBe(3);
  expect(
    read({ pool: 'qualified' })
      .rows.map((r) => r.id)
      .sort(),
  ).toEqual(['qualified', 'unknown']);
  expect(read({ discipline: 'pitching', pool: 'qualified' }).total).toBe(2);
  expect(read({ direction: 'asc' }).rows.at(-1)?.id).toBe('unknown');
  expect(read({ direction: 'desc' }).rows.at(-1)?.id).toBe('unknown');
  expect(
    read({ direction: 'desc' })
      .rows.slice(0, 2)
      .map((r) => r.rank),
  ).toEqual([1, 1]);
  expect(read({ view: 'teams', positions: 'SS', pool: 'qualified' }).total).toBe(2);
  expect(read({ view: 'teams' }).rows[0].values.g).toBe(10);
});
it('hides players with no plate appearances or pitching outs only when requested', () => {
  const f = fixture();
  f.player('empty', f.teams[0], { pa: 0 }, { outs: 0 });
  f.player('batter', f.teams[0], { pa: 12 }, {});
  f.player('pitcher', f.teams[0], { pa: 0 }, { outs: 18 });

  const read = (fields: Record<string, string>) => f.read(parseStatsQuery(fields));
  expect(read({}).total).toBe(3);
  expect(read({ hideNoStats: 'true' }).rows.map((row) => row.id)).toEqual(['batter']);
  expect(read({ discipline: 'pitching', hideNoStats: 'true' }).rows.map((row) => row.id)).toEqual([
    'pitcher',
  ]);
  expect(read({ hideNoStats: 'true', pool: 'qualified' }).total).toBe(0);
});
it('bounds pages, preserves tie ranks across pages and invalidates cached summaries', () => {
  const f = fixture();
  using db = f.db;
  for (let i = 0; i < 28; i++) f.player(`p${String(i).padStart(2, '0')}`, f.teams[0], { hr: 2 });
  const first = f.read(parseStatsQuery({}));
  const second = f.read(parseStatsQuery({ page: '2' }));
  expect(first.rows).toHaveLength(25);
  expect(second.rows).toHaveLength(3);
  expect(second.rows.every((r) => r.rank === 1)).toBe(true);
  expect(second.total).toBe(28);
  expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(28);
  db.exec(
    "UPDATE stats_player_totals SET batting=json_set(batting,'$.hr',5) WHERE player_id='p27'; UPDATE stats_progress SET ordinary_revision=ordinary_revision+1",
  );
  expect(f.read(parseStatsQuery({})).rows[0].id).toBe('p27');
  expect(() => parseStatsQuery({ limit: 1000 })).toThrow();
  expect(() => parseStatsQuery({ sort: 'drop table players' })).toThrow();
  expect(() => parseStatsQuery({ positions: 'bad' })).toThrow();
  expect(() => parseStatsQuery({ page: 0 })).toThrow();
});
it('returns metadata while preparing and isolates phase/season scopes without reading game boxes', () => {
  const f = fixture();
  using db = f.db;
  f.player('alpha', f.teams[0], { hr: 1 });
  db.exec('UPDATE stats_progress SET ready=0');
  expect(f.read(parseStatsQuery({}))).toMatchObject({ status: 'preparing', rows: [], total: 0 });
  db.exec('UPDATE stats_progress SET ready=1');
  expect(f.read(parseStatsQuery({ phase: 'postseason' })).total).toBe(0);
  expect(f.read(parseStatsQuery({ season: 2 })).query.season).toBe(1);
  db.exec('DROP TABLE league_game_events; DROP TABLE league_game_results');
  expect(f.read(parseStatsQuery({})).rows[0].values.hr).toBe(1);
  const plan = db
    .prepare(
      'EXPLAIN QUERY PLAN SELECT * FROM stats_positions WHERE season_id=? AND phase=? AND position=?',
    )
    .all('continental-1', 'regular', 'RF');
  expect(JSON.stringify(plan)).toContain('INDEX');
});

it('includes the latest season progress and season count in league metadata', () => {
  const f = fixture();
  using db = f.db;
  db.exec(`INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
    SELECT 'continental-2',league_id,2,seed,preset,rules,tuning_profile
    FROM seasons WHERE id='continental-1';
    INSERT INTO league_clock(season_id,slate,resume_at) VALUES('continental-2',4,0)`);
  expect(f.read(parseStatsQuery({})).metadata.leagues).toContainEqual(
    expect.objectContaining({
      id: 'continental',
      seasonCount: 2,
      currentSlate: 4,
    }),
  );
});

it('keeps payloads bounded across a larger summary set and uses the scoped summary index', () => {
  const f = fixture();
  using db = f.db;
  db.exec('BEGIN');
  for (let i = 0; i < 1500; i++)
    f.player(`scale-${i}`, f.teams[0], { hr: i % 40, pa: 10, ab: 8, h: 2 });
  db.exec('COMMIT');
  const page = f.read(parseStatsQuery({ page: 20 }));
  expect(page.total).toBe(1500);
  expect(page.rows).toHaveLength(25);
  expect(JSON.stringify(page).length).toBeLessThan(100000);
  const plan = db
    .prepare(
      'EXPLAIN QUERY PLAN SELECT * FROM stats_player_totals WHERE season_id=? AND phase=? AND team_id=?',
    )
    .all('continental-1', 'regular', f.teams[0]);
  expect(JSON.stringify(plan)).toContain('INDEX');
});

it('resolves latest seasons independently and uses postseason qualification games', () => {
  const f = fixture();
  using db = f.db;
  f.player('history', f.teams[0], { pa: 31, hr: 2 });
  db.exec(`INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
    SELECT 'continental-2',league_id,2,seed,preset,rules,tuning_profile FROM seasons WHERE id='continental-1';
    INSERT INTO stats_team_totals SELECT 'continental-2','postseason',team_id,1,batting,pitching,batting_missing,pitching_missing FROM stats_team_totals WHERE team_id=(SELECT min(team_id) FROM stats_team_totals);
    INSERT INTO stats_player_totals SELECT 'continental-2','postseason',team_id,player_id,'{"g":1,"pa":3,"hr":1}','{}','{}','{}' FROM stats_player_totals;
    UPDATE stats_progress SET ordinary_revision=ordinary_revision+1;`);
  expect(f.read(parseStatsQuery({})).total).toBe(0);
  expect(f.read(parseStatsQuery({ season: 1 })).rows[0].values.hr).toBe(2);
  const post = f.read(parseStatsQuery({ phase: 'postseason', pool: 'qualified' }));
  expect(post.rows[0].values.hr).toBe(1);
  expect(post.resolvedSeasons).toEqual(['continental-2']);
  expect(
    f.read(parseStatsQuery({ phase: 'postseason', discipline: 'pitching', pool: 'qualified' }))
      .total,
  ).toBe(0);
});

it('combines career counts across seasons and leagues without season/team or qualification filters', () => {
  const f = fixture();
  using db = f.db;
  f.player('alpha', f.teams[0], { pa: 40, ab: 10, h: 4, hr: 2, tb: 10 });
  f.player('alpha', f.teams[1], { pa: 40, ab: 10, h: 2, hr: 1, tb: 6 });
  f.player('beta', f.teams[1], { pa: 1, ab: 1, h: 0, hr: 0, tb: 0 });
  db.exec(`INSERT INTO leagues(id,name) VALUES('other','Other Baseball League');
    INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
      SELECT 'other-1','other',1,seed,preset,rules,tuning_profile FROM seasons WHERE id='continental-1';
    INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
      SELECT 'continental-2',league_id,2,seed,preset,rules,tuning_profile FROM seasons WHERE id='continental-1';`);
  const extra = (season: string, batting: Record<string, number>) => {
    db.prepare(
      "INSERT INTO stats_player_totals SELECT ?,phase,team_id,player_id,?,pitching,batting_missing,pitching_missing FROM stats_player_totals WHERE season_id='continental-1' AND player_id='alpha' AND team_id=?",
    ).run(season, JSON.stringify(batting), f.teams[0]);
    db.prepare(
      "INSERT INTO stats_team_totals SELECT ?,phase,team_id,games,batting,pitching,batting_missing,pitching_missing FROM stats_team_totals WHERE season_id='continental-1' AND team_id=?",
    ).run(season, f.teams[0]);
  };
  extra('other-1', { g: 1, pa: 5, ab: 4, h: 4, hr: 1, tb: 4 });
  extra('continental-2', { g: 1, pa: 20, ab: 6, h: 2, hr: 3, tb: 12 });
  const all = f.read(
    parseStatsQuery({ timeframe: 'career', team: f.teams[0], season: 1, pool: 'qualified' }),
  );
  expect(all.query).toMatchObject({
    timeframe: 'career',
    league: undefined,
    season: 'latest',
    team: undefined,
    qualified: false,
  });
  expect(all.total).toBe(2);
  expect(all.rows[0]).toMatchObject({ id: 'alpha', values: { hr: 7, h: 12, ab: 30, avg: 0.4 } });
  const continental = f.read(parseStatsQuery({ timeframe: 'career', league: 'continental' }));
  expect(continental.rows[0].values.hr).toBe(6);
  const other = f.read(parseStatsQuery({ timeframe: 'career', league: 'other' }));
  expect(other.rows[0]).toMatchObject({ id: 'alpha', values: { hr: 1, avg: 1 } });
  const teams = f.read(parseStatsQuery({ timeframe: 'career', view: 'teams' }));
  expect(teams.rows.find((row) => row.id === f.teams[0])?.values.g).toBe(30);
  expect(f.read(parseStatsQuery({ timeframe: 'career', phase: 'postseason' })).total).toBe(0);
});

it('derives extra rates from combined counts and leaves absent situational stats unknown', () => {
  const f = fixture();
  using db = f.db;
  const read = createStatsReader(db);
  f.player(
    'extra',
    f.teams[0],
    { pa: 20, ab: 18, h: 6, tb: 9, gidp: 1, sh: 1, sf: 1 },
    { g: 1, outs: 18, so: 6, bb: 2, pitches: 90, strikes: 60, bf: 24, wp: 1 },
    'P',
  );
  f.player(
    'extra',
    f.teams[1],
    { pa: 10, ab: 9, h: 3, tb: 4, gidp: 1, sh: 0, sf: 0 },
    { g: 1, outs: 9, so: 3, bb: 1, pitches: 45, strikes: 30, bf: 12, wp: 0 },
    'P',
  );
  const batter = read(parseStatsQuery({ sort: 'gidp' })).rows.find((row) => row.id === 'extra')!;
  expect(batter.values).toMatchObject({ gidp: 2, sh: 1, sf: 1, tb: 13, lob: null, rispAvg: null });
  const pitcher = f
    .read(parseStatsQuery({ discipline: 'pitching', sort: 'pPerPa' }))
    .rows.find((row) => row.id === 'extra')!;
  expect(pitcher.values).toMatchObject({
    wp: 1,
    gf: null,
    pPerPa: 3.75,
    strikePct: 2 / 3,
    kPer9: 9,
    bbPer9: 3,
  });
});

it('shows available situational counts across stints when earlier games lack them', () => {
  const f = fixture();
  using db = f.db;
  const read = createStatsReader(db);
  f.player('late', f.teams[0], { pa: 20, ab: 18 }, { g: 1, outs: 9 }, 'P');
  f.player(
    'late',
    f.teams[1],
    { pa: 10, ab: 9, lob: 3, rispHits: 2, rispAb: 4 },
    { g: 1, outs: 9, gf: 1 },
    'P',
  );
  expect(read(parseStatsQuery({})).rows.find((row) => row.id === 'late')?.values).toMatchObject({
    lob: 3,
    rispAvg: 0.5,
  });
  expect(
    read(parseStatsQuery({ discipline: 'pitching' })).rows.find((row) => row.id === 'late')?.values
      .gf,
  ).toBe(1);
});

it('returns stored pitching milestones and marks backfilled historical milestones unknown', () => {
  const f = fixture();
  using db = f.db;
  f.player(
    'known-milestones',
    f.teams[0],
    {},
    { g: 1, outs: 27, cg: 1, sho: 1, nh: 1, pg: 1 },
    'P',
  );
  f.player('historical-milestones', f.teams[0], {}, { g: 1, outs: 27 }, 'P');
  db.prepare(
    `UPDATE stats_player_totals SET pitching_missing='{"cg":1,"sho":1,"nh":1,"pg":1}'
     WHERE player_id='historical-milestones'`,
  ).run();
  db.prepare(
    `UPDATE stats_team_totals
     SET pitching=json_set(pitching,'$.cg',2,'$.sho',1,'$.nh',1,'$.pg',1)
     WHERE team_id=?`,
  ).run(f.teams[0]);

  const reader = createStatsReader(db);
  const players = reader(parseStatsQuery({ discipline: 'pitching' }));
  expect(players.rows.find((row) => row.id === 'known-milestones')?.values).toMatchObject({
    cg: 1,
    sho: 1,
    nh: 1,
    pg: 1,
  });
  expect(players.rows.find((row) => row.id === 'historical-milestones')?.values).toMatchObject({
    cg: null,
    sho: null,
    nh: null,
    pg: null,
  });
  const teams = reader(parseStatsQuery({ discipline: 'pitching', view: 'teams' }));
  expect(teams.rows.find((row) => row.id === f.teams[0])?.values).toMatchObject({
    cg: 2,
    sho: 1,
    nh: 1,
    pg: 1,
  });
});

it('reads the entire qualified league cohort and combines traded players', () => {
  const f = fixture();
  using db = f.db;
  for (let i = 0; i < 30; i++)
    f.player(`qualified-${i}`, f.teams[0], { pa: 40, ab: 35, h: 10, bb: 5, hbp: 0, sf: 0, tb: 16 });
  f.player('traded', f.teams[0], { pa: 20, ab: 18, h: 6, bb: 2, hbp: 0, sf: 0, tb: 9 });
  f.player('traded', f.teams[1], { pa: 20, ab: 18, h: 6, bb: 2, hbp: 0, sf: 0, tb: 9 });
  f.player('unqualified', f.teams[0], { pa: 2, ab: 2, h: 1, bb: 0, hbp: 0, sf: 0, tb: 1 });
  const cohort = readStatsCohort(db, parseStatsQuery({ league: 'continental', season: '1' }));
  expect(cohort.ready).toBe(true);
  expect(cohort.players).toHaveLength(31);
  expect(cohort.players.find(p => p.id === 'traded')?.opportunities).toBe(40);
  expect(cohort.players.some(p => p.id === 'unqualified')).toBe(false);
});
