import { randomInt } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import {
  initializeLeague,
  provisionStandaloneLeague,
  readSeason,
  readTeamRoster,
} from '#server/baseball/league/repository';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';
import { placeOnInjuredList } from '#server/baseball/league/workload/injured-list';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { simulateGame } from '#simulation/game';
import { freezeWorldExhibition, readExhibitionSetup } from './world-teams.ts';

vi.mock('node:crypto', async (importOriginal) => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});

it('uses distinct current world teams and freezes rules, manager, roster, and explicit modifiers without writes', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  provisionStandaloneLeague(db, { league: 'coastal', seed: 82, preset: 'short' });
  const setup = readExhibitionSetup(db);
  const farm = db
    .prepare(
      `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='farm' LIMIT 1`,
    )
    .get();
  expect(farm).toBeDefined();
  expect(setup.teams.some(({ id }) => id === farm!.id)).toBe(false);
  expect(setup.teams.length).toBeGreaterThan(2);
  expect(setup.away).toBeDefined();
  expect(setup.home).not.toBe(setup.away);
  const teams = db
    .prepare(
      `SELECT t.id,d.league_id AS leagueId FROM teams t
       JOIN divisions d ON d.id=t.division_id ORDER BY d.league_id,t.id`,
    )
    .all();
  const away = teams.find((team) => team.leagueId === 'continental')!;
  const home = teams.find((team) => team.leagueId === 'coastal')!;
  const selection = {
    away: String(away.id),
    home: String(home.id),
    modifier: 'none',
    designatedHitter: false,
    regulationInnings: 1,
  } as const;
  expect(() => freezeWorldExhibition(db, { ...selection, away: String(farm!.id) })).toThrow();
  const unavailable = readTeamRoster(db, selection.away)!.lineup[0].id;
  placeOnInjuredList(db, unavailable, 3);
  const logo = db.prepare('SELECT logo_id FROM teams WHERE id=?').get(selection.away)!.logo_id;
  const before = db.prepare('SELECT total_changes() AS total').get()!.total;
  const game = freezeWorldExhibition(db, selection);
  const roster = readTeamRoster(db, selection.away, true)!;
  const season = readSeason(db, 'continental')!;
  const manager = readSeasonManager(db, season.id, selection.away)!;
  expect(game.fixture.away.id).toBe(selection.away);
  expect(game.fixture.home.id).toBe(selection.home);
  expect(game.fixture.away.name).toBe(roster.team.name);
  expect(game.fixture.away.logoId).toBe(logo);
  expect(game.fixture.away.manager?.id).toBe(manager.id);
  expect(game.fixture.away.managerStrategy?.managerId).toBe(manager.id);
  expect(game.fixture.away.startingPitcher.id).toBeTruthy();
  expect(game.fixture.away.lineup).toHaveLength(9);
  expect(game.fixture.away.lineup.map(({ id }) => id)).not.toContain(unavailable);
  expect(game.fixture.away.available?.bench.map(({ id }) => id)).not.toContain(unavailable);
  expect(game.fixture.away.lineup).toContainEqual(
    expect.objectContaining({ id: game.fixture.away.startingPitcher.id, position: 'P' }),
  );
  expect(game.fixture.rules).toMatchObject({
    designatedHitter: false,
    regulationInnings: 1,
    automaticRunner: false,
  });
  expect(game.fixture.gameModifier).toBeUndefined();
  const forced = freezeWorldExhibition(db, {
    ...selection,
    designatedHitter: true,
    modifier: 'luckyPitcher',
  });
  expect(forced.fixture.away.lineup.some(({ position }) => position === 'DH')).toBe(true);
  expect(forced.fixture.gameModifier).toMatchObject({ kind: 'luckyPitcher' });
  expect([
    forced.fixture.away.startingPitcher.id,
    forced.fixture.home.startingPitcher.id,
  ]).toContain(forced.fixture.gameModifier?.targetId);
  expect(() => freezeWorldExhibition(db, { ...selection, home: selection.away })).toThrow();
  expect(() => freezeWorldExhibition(db, { ...selection, away: 'missing' })).toThrow();
  const result = simulateGame(game.fixture, game.pitchers, game.tuning, game.engine);
  expect(result.away.runs).not.toBe(result.home.runs);
  expect(db.prepare('SELECT total_changes() AS total').get()!.total).toBe(before);
});

it('keeps the preview lineup when the game seed changes', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const selection = {
    away: 'south-4',
    home: 'south-5',
    modifier: 'none',
    designatedHitter: false,
    regulationInnings: 1,
  } as const;
  vi.mocked(randomInt)
    .mockImplementationOnce(() => 0)
    .mockImplementationOnce(() => 8);
  const preview = freezeWorldExhibition(db, selection).fixture;
  const started = freezeWorldExhibition(db, selection).fixture;
  expect([preview.seed, started.seed]).toEqual([0, 8]);
  expect(started.away.lineup).toEqual(preview.away.lineup);
  expect(started.home.lineup).toEqual(preview.home.lineup);
});

it('offers fixture fallback when fewer than two teams can play under one rule set', () => {
  using db = openLeagueDatabase();
  expect(readExhibitionSetup(db)).toEqual({ teams: [], designatedHitter: true });
  initializeLeague(db, { seed: 81, preset: 'short' });
  db.exec(`UPDATE players SET retired=1 WHERE id IN (
    SELECT id FROM club_roster WHERE team_id<>(SELECT min(t.id) FROM teams t
      JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary')
  )`);
  const setup = readExhibitionSetup(db);
  expect(setup.teams).toHaveLength(1);
  expect(setup.away).toBeUndefined();
  expect(setup.home).toBeUndefined();
});

it('freezes current pitching experience and manager research from committed history', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const scheduled = db
    .prepare(
      `SELECT id,season_id AS season,away_team_id AS away,home_team_id AS home
       FROM scheduled_games ORDER BY slate,slot LIMIT 1`,
    )
    .get()!;
  const away = String(scheduled.away);
  const selection = {
    away,
    home: String(scheduled.home),
    designatedHitter: false,
    regulationInnings: 9,
    modifier: 'none',
  } as const;
  const initial = freezeWorldExhibition(db, selection);
  const pitcher = initial.fixture.away.startingPitcher.id;
  const batter = readTeamRoster(db, away)!.lineup[0].id;
  const box = {
    batting: [{ playerId: pitcher, hits: 1, walks: 0, atBats: 4 }],
    pitchingAppearances: [{ playerId: pitcher, outs: 20, hits: 3, walks: 1 }],
    details: {
      batting: {
        [pitcher]: { plateAppearances: 40, totalBases: 1, hitByPitch: 0, sacrificeFlies: 0 },
      },
    },
  };
  db.prepare(
    `INSERT INTO league_game_runs (game_id,inputs,snapshot,cursor,status,inning,batting,
     away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
     VALUES(?,?,'{}',0,'final',9,'home',3,1,1,1,0,0)`,
  ).run(String(scheduled.id), JSON.stringify({ fixture: initial.fixture }));
  db.prepare(
    `INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter)
     VALUES(?,1,?,'{}')`,
  ).run(
    String(scheduled.id),
    JSON.stringify({ away: box, home: { batting: [], pitchingAppearances: [] } }),
  );
  db.prepare(
    `INSERT INTO stats_player_totals
     (season_id,phase,team_id,player_id,batting,pitching,batting_missing,pitching_missing)
     VALUES(?,'regular',?,?,?,'{}','{}','{}')`,
  ).run(
    String(scheduled.season),
    away,
    batter,
    JSON.stringify({ pa: 40, ab: 35, h: 12, bb: 5, hbp: 0, sf: 0, tb: 20 }),
  );
  const frozen = freezeWorldExhibition(db, selection).fixture.away;
  expect(frozen.startingPitcher.pitcherBattingFamiliarity).toBeCloseTo(
    (initial.fixture.away.startingPitcher.pitcherBattingFamiliarity ?? 0) + 0.5,
  );
  expect(frozen.managerResearch?.[batter]).toMatchObject({ plateAppearances: 40 });
  expect(frozen.managerPitchingResearch?.[pitcher]).toMatchObject({
    role: 'pitcher',
    opportunities: 24,
  });
});

it('keeps Moon world-exhibition pitcher batting familiarity experience-only', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  db.prepare("UPDATE leagues SET classification='moon' WHERE competition_kind='ordinary'").run();
  const teams = db
    .prepare(
      `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary' ORDER BY t.id LIMIT 2`,
    )
    .all();
  const frozen = freezeWorldExhibition(db, {
    away: String(teams[0].id),
    home: String(teams[1].id),
    modifier: 'none',
    designatedHitter: false,
    regulationInnings: 1,
  }).fixture.away;

  expect(readTeamRoster(db, String(teams[0].id))?.team.classification).toBe('moon');
  expect(frozen.startingPitcher.pitcherBattingFamiliarity).toBe(0);
  expect(
    frozen.available?.relief.every(
      ({ pitcherBattingFamiliarity }) => pitcherBattingFamiliarity === 0,
    ),
  ).toBe(true);
});
