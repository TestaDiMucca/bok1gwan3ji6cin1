import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import {
  combinePublicValues,
  publicSeasonValues,
  readPublicValues,
  unavailablePublicValue,
} from './public-values.ts';
import { parkSeason, parkProfiles } from './park-factors.ts';

function fixture() {
  const db = openLeagueDatabase();
  initializeLeague(db, { seed: 62, preset: 'short' });
  const teams = db
    .prepare("SELECT team_id FROM season_clubs WHERE season_id='continental-1' ORDER BY team_id")
    .all()
    .map((r) => String(r.team_id));
  const season = 'continental-1';
  const batting = {
    g: 1,
    pa: 10,
    ab: 8,
    h: 3,
    doubles: 1,
    triples: 0,
    hr: 1,
    bb: 2,
    hbp: 0,
    sf: 0,
    tb: 7,
    sb: 0,
    cs: 0,
  };
  const pitching = { g: 1, outs: 18, hr: 1, bb: 2, hbp: 0, so: 6 };
  const addPlayer = (id: string, team: string, b: object, p: object, dh = 0) => {
    db.prepare("INSERT INTO stats_player_totals VALUES(?,'regular',?,?,?,?,?,'{}')").run(
      season,
      team,
      id,
      JSON.stringify(b),
      JSON.stringify(p),
      '{}',
    );
    db.prepare('INSERT INTO public_role_stats VALUES(?,?,?,?,?,?)').run(season, team, id, 1, 1, dh);
  };
  const addPark = (park: string, revision: number, team: string, off: object, games = 1) => {
    const summary = { batting: off, battingMissing: {}, pitching: {}, pitchingMissing: {} };
    db.prepare('INSERT INTO park_team_stats VALUES(?,?,?,?,?,?,?)').run(
      season,
      park,
      revision,
      team,
      games,
      JSON.stringify(summary),
      JSON.stringify(summary),
    );
  };
  const addExposure = (park: string, revision: number, team: string, id: string, b: object) =>
    db
      .prepare('INSERT INTO park_player_stats VALUES(?,?,?,?,?,?,?)')
      .run(season, park, revision, team, id, JSON.stringify(b), '{}');
  return { db, teams, season, batting, pitching, addPlayer, addPark, addExposure };
}

it('normalizes park factors by opportunity and preserves revisions', () => {
  const f = fixture();
  using db = f.db;
  const neutral = {
    g: 10,
    pa: 100,
    ab: 90,
    h: 20,
    hr: 2,
    doubles: 4,
    triples: 1,
    bb: 10,
    hbp: 0,
    sf: 0,
    tb: 32,
    r: 10,
  };
  f.addPark('a', 1, f.teams[0], neutral, 10);
  f.addPark('b', 1, f.teams[0], neutral, 10);
  f.addPark('a', 2, f.teams[1], neutral, 10);
  const factors = parkSeason(db, f.season).factors;
  expect(factors.get(JSON.stringify(['a', 1]))?.find((x) => x.metric === 'hits')).toMatchObject({
    factor: 100,
    provisional: true,
  });
  expect(parkProfiles(db, 'a').map((x) => x.revision)).toEqual([2, 1]);
});

it('combines traded exposure and keeps missing history unavailable', () => {
  const f = fixture();
  using db = f.db;
  const b = f.batting;
  f.addPlayer('traded', f.teams[0], b, {}, 1);
  f.addPlayer('traded', f.teams[1], b, {}, 1);
  f.addPlayer('missing', f.teams[0], b, {}, 1);
  const team = { ...b, r: 3 };
  f.addPark('a', 1, f.teams[0], team);
  f.addPark('b', 1, f.teams[1], team);
  f.addExposure('a', 1, f.teams[0], 'traded', b);
  f.addExposure('b', 1, f.teams[1], 'traded', b);
  const values = readPublicValues(db, [f.season]);
  expect(values.get('traded')?.opsPlus).toBeCloseTo(100);
  expect(values.get('missing')?.opsPlus).toBeNull();
  expect(values.get('traded')?.war.position).toBeCloseTo(-35 / 162 / 10);
  expect(values.get('traded')?.war.total).not.toBeNull();
});

it('credits pitching and batting separately and marks missing role evidence', () => {
  const f = fixture();
  using db = f.db;
  f.addPlayer('two-way', f.teams[0], f.batting, f.pitching, 1);
  f.addPlayer('unknown', f.teams[1], f.batting, {});
  db.prepare('DELETE FROM public_role_stats WHERE player_id=?').run('unknown');
  const values = publicSeasonValues(db, f.season);
  const war = values.get('two-way')!.value.war;
  expect(war.batting).not.toBeNull();
  expect(war.pitching).not.toBeNull();
  expect(war.total).toBeCloseTo(war.batting! + war.pitching! + war.fielding! + war.position!);
  expect(values.get('unknown')!.value.war.total).toBeNull();
  expect(values.get('unknown')!.value.war.fielding).toBeNull();
  expect(db.isTransaction).toBe(false);
  inTransaction(db, () => expect(db.isTransaction).toBe(true));
});

it('adjusts equal hitters for different park exposure', () => {
  const f = fixture();
  using db = f.db;
  f.addPlayer('home-run-park', f.teams[0], f.batting, {}, 1);
  f.addPlayer('quiet-park', f.teams[1], f.batting, {}, 1);
  const high = {
    g: 10,
    pa: 100,
    ab: 90,
    h: 35,
    hr: 8,
    doubles: 6,
    triples: 1,
    bb: 10,
    hbp: 0,
    sf: 0,
    tb: 67,
    r: 25,
  };
  const low = {
    g: 10,
    pa: 100,
    ab: 90,
    h: 15,
    hr: 1,
    doubles: 2,
    triples: 0,
    bb: 10,
    hbp: 0,
    sf: 0,
    tb: 20,
    r: 7,
  };
  f.addPark('high', 1, f.teams[0], high);
  f.addPark('low', 1, f.teams[1], low);
  f.addExposure('high', 1, f.teams[0], 'home-run-park', f.batting);
  f.addExposure('low', 1, f.teams[1], 'quiet-park', f.batting);
  const values = readPublicValues(db, [f.season]);
  expect(values.get('home-run-park')!.opsPlus!).toBeLessThan(values.get('quiet-park')!.opsPlus!);
});

it('keeps uncovered errors separate from OAA credit', () => {
  const f = fixture();
  using db = f.db;
  f.addPlayer('fielder', f.teams[0], f.batting, {}, 0);
  const counts = {
    g: 1,
    fieldOuts: 27,
    po: 20,
    assists: 7,
    errors: 3,
    opportunities: 30,
    recordedOuts: 25,
    expectedOuts: 24,
    referenceGames: 1,
  };
  db.prepare('INSERT INTO stats_fielding_totals VALUES(?,?,?,?,?,?)').run(
    f.season,
    'regular',
    f.teams[0],
    'fielder',
    'SS',
    JSON.stringify(counts),
  );
  db.prepare('INSERT INTO public_field_coverage VALUES(?,?,?,?,?,?,?)').run(
    f.season,
    f.teams[0],
    'fielder',
    'SS',
    1,
    20,
    1,
  );
  const war = publicSeasonValues(db, f.season).get('fielder')!.value.war;
  expect(war.fielding).toBeCloseTo((0.48 - (0.75 * 10) / 110) / 10);
  expect(war.position).toBeCloseTo((7.5 * 27) / 1458 / 10);
});

it('does not sum incompatible public WAR versions', () => {
  const first = unavailablePublicValue();
  const second = unavailablePublicValue();
  const result = combinePublicValues([
    { ...first, value: { ...first.value, war: { ...first.value.war, total: 2 } } },
    {
      ...second,
      value: { ...second.value, war: { ...second.value.war, total: 3, version: 'public-war-v2' } },
    },
  ]);
  expect(result.war.total).toBeNull();
  expect(result.incompatibleWarVersions).toEqual(['public-war-v1', 'public-war-v2']);
});

it('calculates ERA+ from earned runs and park-adjusted pitching exposure', () => {
  const f = fixture();
  using db = f.db;
  const park = { ...f.batting, r: 10 };
  f.addPark('a', 1, f.teams[0], park);
  f.addPark('b', 1, f.teams[1], park);
  for (const [id, team, parkId, er] of [
    ['good', f.teams[0], 'a', 1],
    ['poor', f.teams[1], 'b', 3],
  ] as const) {
    const pitching = { g: 1, outs: 18, er };
    f.addPlayer(id, team, {}, pitching);
    db.prepare('INSERT INTO park_pitcher_stats VALUES(?,?,?,?,?,?,?)').run(
      f.season,
      parkId,
      1,
      team,
      id,
      JSON.stringify(pitching),
      '{}',
    );
  }
  const values = readPublicValues(db, [f.season]);
  expect(values.get('good')?.eraPlus).toBeCloseTo(200);
  expect(values.get('poor')?.eraPlus).toBeCloseTo(200 / 3);
  expect(values.get('good')?.eraPlusProvisional).toBe(true);
  db.prepare('DELETE FROM park_pitcher_stats WHERE player_id=?').run('good');
  db.exec('UPDATE stats_progress SET revision=revision+1');
  expect(publicSeasonValues(db, f.season).get('good')?.value.eraPlus).toBeNull();
});
