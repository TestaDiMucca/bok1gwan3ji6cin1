import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { applyMigrations, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { initializeLeague, readTeamRoster } from '#server/baseball/league/repository';
import { permitsPositionRemoval } from './coverage.ts';

it('preserves development receipts when adding the DH conversion outcome', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, -1));
  initializeLeague(db, { seed: 48, preset: 'short' });
  const season = db.prepare('SELECT id FROM seasons LIMIT 1').get()!.id;
  const player = db.prepare('SELECT id FROM players LIMIT 1').get()!.id;
  const insert = db.prepare('INSERT INTO player_development_receipts VALUES(?,?,?,?,?,?)');
  insert.run(season, player, 'added', '{}', '{}', '{}');
  applyMigrations(db);
  expect(db.prepare('SELECT outcome FROM player_development_receipts').get()?.outcome).toBe(
    'added',
  );
  db.prepare('UPDATE player_development_receipts SET outcome=?').run('converted');
  expect(db.prepare('PRAGMA foreign_key_check').all()).toHaveLength(0);
});

it('protects the starting card when a fielding role is removed or converted', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 48, preset: 'short' });
  const team = String(db.prepare('SELECT team_id FROM club_roster LIMIT 1').get()!.team_id);
  const roster = readTeamRoster(db, team)!;
  const catcher = roster.lineup.find((p) => p.position === 'C')!;
  const bench = roster.bench[0];
  const update = db.prepare('UPDATE players SET player=? WHERE id=?');
  for (const player of [...roster.lineup, ...roster.bench]) {
    const position = player.position === 'C' && player.id !== catcher.id ? 'DH' : player.position;
    const trainedPositions = position === 'DH' ? [] : [position];
    update.run(
      JSON.stringify({ ...player, position, trainedPositions, secondaryPositions: [] }),
      player.id,
    );
  }
  const converted = {
    position: 'DH' as const,
    trainedPositions: ['C'] as const,
    secondaryPositions: ['C'] as const,
  };
  expect(permitsPositionRemoval(db, team, catcher.id, converted, 0)).toBe(true);
  const removed = { position: 'DH' as const, trainedPositions: [], secondaryPositions: [] };
  expect(permitsPositionRemoval(db, team, catcher.id, removed, 0)).toBe(false);
  const row = db.prepare('SELECT player FROM players WHERE id=?').get(bench.id)!;
  const reserve = JSON.parse(String(row.player));
  update.run(
    JSON.stringify({ ...reserve, trainedPositions: [...reserve.trainedPositions, 'C'] }),
    bench.id,
  );
  expect(permitsPositionRemoval(db, team, catcher.id, removed, 0)).toBe(true);
});
