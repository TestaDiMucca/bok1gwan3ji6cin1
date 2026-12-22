import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { applyMigrations, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { parkLayoutSchema } from '#server/infrastructure/storage/schema/park-layout-schema';
import { ensureCity } from '#server/application/management/world/world';
import { initializeLeague } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { readPark, createPark, savePark } from './repository.ts';
import { maintenanceCondition, processParkMaintenance } from './maintenance.ts';
import { parkDetail } from './detail.ts';

it('migrates worn fields without changing their walls or other quirks', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, migrations.indexOf(parkLayoutSchema)));
  const city = ensureCity(db, 'Old Park City');
  const walls = { leftField: 300, centerField: 390, rightField: 340 };
  const park = createPark(db, city, {
    name: 'Old Field',
    capacity: 1000,
    wallDistances: walls,
    quirks: [
      { key: 'lumpyGrass', strength: 1 },
      { key: 'triplesAlley', strength: 1 },
    ],
  });
  db.prepare('UPDATE world_parks SET quirks=? WHERE id=?').run(
    JSON.stringify([
      { key: 'lumpyGrass', strength: 1 },
      { key: 'triplesAlley', strength: 1 },
    ]),
    park.id,
  );
  applyMigrations(db);
  const migrated = readPark(db, park.id)!;
  expect(migrated.wallDistances).toEqual(walls);
  expect(migrated.surface?.condition).toBe(65);
  expect(migrated.layout?.legacyWalls).toBe(true);
  expect(migrated.quirks.map((q) => q.key)).not.toContain('lumpyGrass');
});

it('validates connected sections and rejects stale park edits', () => {
  using db = openLeagueDatabase();
  const city = ensureCity(db, 'Layout City');
  const park = createPark(db, city, {
    name: 'Field',
    capacity: 1000,
    wallDistances: { leftField: 320, centerField: 400, rightField: 330 },
    quirks: [],
  });
  const input = {
    ...park,
    layout: {
      ...park.layout!,
      sections: [
        { from: -45, to: -5, type: 'wall', material: 'wood', height: 10 },
        { from: 0, to: 45, type: 'open', material: 'neutral', height: 0 },
      ],
    },
  };
  expect(() => savePark(db, city, park.id, input)).toThrow('connect');
  const saved = savePark(db, city, park.id, { ...park, surface: { type: 'turf', condition: 70 } });
  expect(saved.surface).toEqual({ type: 'turf', condition: 70 });
  expect(() => savePark(db, city, park.id, park)).toThrow();
  expect(parkDetail(db, park.id)?.attendance.games).toBe(0);
});

it('weights annual maintenance by frozen home games and preserves funding', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'park-maintenance-'));
  const db = openLeagueDatabase(directory);
  try {
    initializeLeague(db, { seed: 26, preset: 'short' });
    await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: 'continental',
      limit: { kind: 'through-slate', slate: 1 },
      slatePauseMs: 0,
      signal: new AbortController().signal,
    });
    const games = db
      .prepare(
        `SELECT g.id,g.home_team_id,g.season_id,o.ordinal FROM scheduled_games g
      JOIN league_game_results r ON r.game_id=g.id
      JOIN club_season_ordinals o ON o.team_id=g.home_team_id AND o.season_id=g.season_id
      WHERE g.phase='regular' AND g.slate=1 ORDER BY g.id LIMIT 3`,
      )
      .all();
    expect(games).toHaveLength(3);
    const id = String(db.prepare('SELECT id FROM world_parks ORDER BY id LIMIT 1').get()!.id);
    const park = readPark(db, id)!;
    const date = Date.parse('2025-06-15T12:00:00Z');
    for (const [i, game] of games.entries()) {
      db.prepare('UPDATE scheduled_games SET scheduled_at=? WHERE id=?').run(date, game.id);
      db.prepare(
        "UPDATE league_game_runs SET inputs=json_set(inputs,'$.fixture.parkContext.id',?) WHERE game_id=?",
      ).run(id, game.id);
      db.prepare(
        `UPDATE club_season_allocations SET annual_budget=?,farm_allowance=0,sponsorship_bonus=0,policy_version=?
        WHERE team_id=? AND club_season_ordinal=?`,
      ).run(
        initialFinancialPolicy.baseBudgets[park.tier] * (i === 0 ? 1 : 0.5),
        initialFinancialPolicy.fundingVersion,
        game.home_team_id,
        game.ordinal,
      );
    }
    db.prepare('UPDATE world_parks SET condition=65,maintenance_year=2025 WHERE id=?').run(id);
    const funding = db
      .prepare('SELECT * FROM club_season_allocations ORDER BY team_id,club_season_ordinal')
      .all();
    const now = Date.parse('2026-06-15T12:00:00Z');
    expect(processParkMaintenance(db, now)).toBe(true);
    const updated = readPark(db, id)!;
    expect(updated.surface?.condition).toBeCloseTo(maintenanceCondition(65, 3, 2 / 3));
    expect(updated.maintenance?.year).toBe(2026);
    expect(processParkMaintenance(db, now)).toBe(false);
    expect(
      db
        .prepare('SELECT * FROM club_season_allocations ORDER BY team_id,club_season_ordinal')
        .all(),
    ).toEqual(funding);
    const other = String(
      db.prepare('SELECT id FROM world_parks WHERE id<>? ORDER BY id LIMIT 1').get(id)!.id,
    );
    db.prepare('UPDATE world_parks SET condition=65,maintenance_year=2023 WHERE id=?').run(other);
    for (const game of games)
      db.prepare(
        "UPDATE league_game_runs SET inputs=json_set(inputs,'$.fixture.parkContext.id',?) WHERE game_id=?",
      ).run(other, game.id);
    db.prepare(
      'UPDATE club_season_allocations SET policy_version=? WHERE team_id=? AND club_season_ordinal=?',
    ).run(
      'manual-' + initialFinancialPolicy.fundingVersion,
      games[0].home_team_id,
      games[0].ordinal,
    );
    db.prepare(
      'UPDATE club_season_allocations SET policy_version=? WHERE team_id=? AND club_season_ordinal=?',
    ).run('unknown', games[1].home_team_id, games[1].ordinal);
    expect(processParkMaintenance(db, now)).toBe(true);
    const receipts = db
      .prepare('SELECT year,evidence FROM park_maintenance_years WHERE park_id=? ORDER BY year')
      .all(other);
    expect(receipts.map((r) => r.year)).toEqual([2023, 2024, 2025]);
    expect(JSON.parse(String(receipts[0].evidence))).toMatchObject({ gap: true, games: 0 });
    expect(JSON.parse(String(receipts[2].evidence))).toMatchObject({
      games: 3,
      missingFunding: 1,
      fundingRatio: 5 / 6,
    });
    expect(processParkMaintenance(db, now)).toBe(false);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 30000);
