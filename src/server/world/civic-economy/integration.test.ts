import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { buildApp } from '#server/app';
import { readCityTicketReceipts } from '#server/baseball/offseason/finance/ticket-receipts';
import { initializeLeague } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { readCity } from '#server/world/cities/repository';
import { saveEnrichedCity } from '#server/world/cities/editor';
import { applyMigrations, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { civicEconomySchema } from '#server/infrastructure/storage/schema/civic-economy-schema';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { cancelCityEvent, createCityEvent, readCityEventPage } from './events.ts';
import { recordGameAttendance } from './attendance.ts';
import { regionalAudience } from './audience.ts';

it('records dated admissions and receipts through finalization and preserves them on retry', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'civic-attendance-'));
  const filename = join(directory, 'world.sqlite');
  const db = openLeagueDatabase(directory);
  try {
    initializeLeague(db, { seed: 19, preset: 'short' });
    const day = '2040-06-12';
    const date = Date.parse(day + 'T12:00:00Z');
    const game = db
      .prepare(
        `SELECT g.id,p.city_id AS city,g.home_team_id AS team FROM scheduled_games g
      JOIN teams t ON t.id=g.home_team_id JOIN world_parks p ON p.id=t.park_id
      WHERE g.slate=1 ORDER BY g.slot LIMIT 1`,
      )
      .get()!;
    db.prepare('UPDATE world_parks SET capacity=1000').run();
    db.prepare("UPDATE scheduled_games SET scheduled_at=?,home_time_zone='UTC' WHERE slate<=2").run(
      date,
    );
    const city = String(game.city);
    const event = createCityEvent(db, city, { name: 'Street fair', day });
    const cancelled = createCityEvent(db, city, { name: 'Market', day });
    cancelCityEvent(db, city, cancelled.id);
    const allocations = db
      .prepare('SELECT * FROM club_season_allocations ORDER BY team_id,club_season_ordinal')
      .all();
    const playThrough = (slate: number) =>
      fastForwardLeague(db, filename, {
        leagueId: 'continental',
        limit: { kind: 'through-slate', slate },
        slatePauseMs: 0,
        signal: new AbortController().signal,
      });
    expect(await playThrough(1)).toBeGreaterThan(0);
    db.prepare('UPDATE world_parks SET capacity=2000').run();
    expect(await playThrough(2)).toBeGreaterThan(0);
    const attendance = db.prepare('SELECT * FROM game_attendance WHERE game_id=?').get(game.id)!;
    expect(attendance).toMatchObject({
      day,
      dated: 1,
      capacity: 1000,
      event_ids: JSON.stringify([event.id]),
    });
    expect(
      db
        .prepare('SELECT team_id,milliunits FROM club_ticket_receipts WHERE game_id=?')
        .get(game.id),
    ).toEqual({ team_id: game.team, milliunits: attendance.admissions });
    const uses = db
      .prepare(
        'SELECT count(*) AS games,sum(admissions) AS admissions FROM game_attendance GROUP BY park_id',
      )
      .all();
    expect(uses.some(({ games }) => Number(games) > 1)).toBe(true);
    const expandedPark = db
      .prepare(
        `SELECT a.park_id FROM game_attendance a
      WHERE a.capacity=2000 AND EXISTS (
        SELECT 1 FROM game_attendance first WHERE first.park_id=a.park_id AND first.capacity=1000
      ) LIMIT 1`,
      )
      .get();
    expect(expandedPark).toBeDefined();
    const total = db
      .prepare('SELECT sum(admissions) AS n FROM game_attendance WHERE park_id=?')
      .get(expandedPark!.park_id)?.n;
    expect(Number(total)).toBeLessThanOrEqual(1000);
    cancelCityEvent(db, city, event.id);
    const writer = createWriteQueue(filename);
    try {
      await writer.write([{ statsGameId: String(game.id) }]);
      expect(db.prepare('SELECT * FROM game_attendance WHERE game_id=?').get(game.id)).toEqual(
        attendance,
      );
    } finally {
      await writer.close();
    }
    expect(
      db
        .prepare('SELECT * FROM club_season_allocations ORDER BY team_id,club_season_ordinal')
        .all(),
    ).toEqual(allocations);
    const excluded = String(
      db.prepare('SELECT game_id FROM game_attendance WHERE game_id<>? LIMIT 1').get(game.id)
        ?.game_id,
    );
    expect(excluded).not.toBe('undefined');
    db.prepare('DELETE FROM game_attendance WHERE game_id=?').run(excluded);
    expect(
      db.prepare('SELECT 1 FROM club_ticket_receipts WHERE game_id=?').get(excluded),
    ).toBeUndefined();
    db.prepare("UPDATE league_game_results SET forfeiting_side='home' WHERE game_id=?").run(
      excluded,
    );
    recordGameAttendance(db, excluded);
    expect(
      db.prepare('SELECT 1 FROM game_attendance WHERE game_id=?').get(excluded),
    ).toBeUndefined();
    db.prepare('UPDATE league_game_results SET forfeiting_side=NULL WHERE game_id=?').run(excluded);
    db.prepare(
      "UPDATE league_game_runs SET inputs=json_remove(inputs,'$.fixture.parkContext') WHERE game_id=?",
    ).run(excluded);
    recordGameAttendance(db, excluded);
    expect(
      db.prepare('SELECT 1 FROM game_attendance WHERE game_id=?').get(excluded),
    ).toBeUndefined();
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 20_000);

it('counts rail sources once across overlapping lines and shares them among clubs', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 19, preset: 'short' });
  const [home, visitor, source] = db
    .prepare('SELECT id,population FROM world_cities ORDER BY id LIMIT 3')
    .all();
  const [first, second] = db
    .prepare(
      `SELECT t.id FROM teams t JOIN season_clubs sc ON sc.team_id=t.id
    JOIN seasons s ON s.id=sc.season_id AND s.schedule_published=1
    JOIN leagues l ON l.id=s.league_id AND l.competition_kind='ordinary'
    GROUP BY t.id ORDER BY t.id LIMIT 2`,
    )
    .all();
  db.prepare('UPDATE teams SET city_id=NULL').run();
  db.prepare('UPDATE teams SET city_id=? WHERE id=?').run(home.id, first.id);
  db.prepare('UPDATE teams SET city_id=? WHERE id=?').run(visitor.id, second.id);
  const network = {
    lines: [
      [home.id, visitor.id],
      [visitor.id, source.id],
      [home.id, source.id],
      [home.id, source.id],
    ].map((stops) => ({ stops })),
    stations: [],
  };
  db.prepare('INSERT OR REPLACE INTO world_rail VALUES(1,?,?)').run(
    'test',
    JSON.stringify(network),
  );
  const audiences = regionalAudience(db);
  expect(audiences[String(first.id)]).toBe(
    Math.min(
      Number(home.population),
      Math.floor(Number(visitor.population) * 0.1 + Number(source.population) * 0.05),
    ),
  );
  expect(audiences[String(second.id)]).toBe(
    Math.min(
      Number(visitor.population),
      Math.floor(Number(home.population) * 0.1 + Number(source.population) * 0.05),
    ),
  );
});

it('adds the civic records on upgrade and edits population through the existing city owner', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, migrations.indexOf(civicEconomySchema)));
  applyMigrations(db);
  initializeLeague(db, { seed: 19, preset: 'short' });
  const clubs = db.prepare('SELECT id,city_id,park_id FROM teams ORDER BY id').all();
  const schedule = db.prepare('SELECT id FROM scheduled_games ORDER BY id').all();
  const city = readCity(db, String(clubs[0].city_id))!;
  saveEnrichedCity(db, city.id, { ...city, population: 1000, hostOverride: 'topLevel' });
  expect(readCity(db, city.id)).toMatchObject({
    population: 1000,
    tier: 'hometownOnly',
    hostTier: 'topLevel',
  });
  expect(db.prepare('SELECT id,city_id,park_id FROM teams ORDER BY id').all()).toEqual(clubs);
  expect(db.prepare('SELECT id FROM scheduled_games ORDER BY id').all()).toEqual(schedule);
});

it('publishes city attendance and records ticket receipts through normal host playback', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'live-civic-attendance-'));
  const db = openLeagueDatabase(directory);
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    initializeLeague(db, { seed: 19, preset: 'short' });
    const game = db
      .prepare(
        `SELECT g.id,p.city_id AS city,g.home_team_id AS team
      FROM scheduled_games g JOIN teams t ON t.id=g.home_team_id
      JOIN world_parks p ON p.id=t.park_id WHERE g.slate=1 ORDER BY g.slot LIMIT 1`,
      )
      .get()!;
    expect(
      db.prepare('SELECT 1 FROM league_game_results WHERE game_id=?').get(game.id),
    ).toBeUndefined();
    app = buildApp({ dataDirectory: directory, leaguePacing: { pitchMs: 0, slatePauseMs: 30000 } });
    await app.ready();
    await expect
      .poll(() => db.prepare('SELECT 1 FROM league_game_results WHERE game_id=?').get(game.id), {
        timeout: 12000,
      })
      .toBeDefined();
    const city = String(game.city);
    const page = await app.inject('/api/cities/' + encodeURIComponent(city));
    expect(page.statusCode).toBe(200);
    const { attendance } = page.json().civicEconomy;
    expect(attendance).toContainEqual(expect.objectContaining({ gameId: game.id, dated: false }));
    const played = attendance.find(({ gameId }: { gameId: string }) => gameId === game.id);
    expect(played.admissions).toBeGreaterThan(0);
    expect(played.admissions).toBeLessThanOrEqual(played.capacity);
    expect(readCityTicketReceipts(db, city)).toContainEqual(
      expect.objectContaining({
        teamId: game.team,
        units: played.admissions / 1000,
      }),
    );
    expect(page.json().civicEconomy).not.toHaveProperty('receipts');
  } finally {
    await app?.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 20_000);

it('lists late calendar entries in the next management page', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 19, preset: 'short' });
  const city = String(db.prepare('SELECT id FROM world_cities ORDER BY id LIMIT 1').get()?.id);
  for (let day = 1; day <= 31; day++)
    createCityEvent(db, city, {
      name: 'Event ' + day,
      day: `2040-07-${String(day).padStart(2, '0')}`,
    });
  const first = readCityEventPage(db, city, '2040-07-01', 1);
  const second = readCityEventPage(db, city, '2040-07-01', 2);
  expect(first.hasNext).toBe(true);
  expect(second.events.map(({ name }) => name)).toEqual(['Event 31']);
  expect(second.hasNext).toBe(false);
});
