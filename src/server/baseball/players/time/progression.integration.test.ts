import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { generateRoster } from '#server/world/seeding/players/roster';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import { processWorldTime, projectedAge, setAgingEnabled } from './clock.ts';
import { readPlayerTime, savePlayerTime } from './admin.ts';
import { advanceCivicPopulation, civicMonth } from '#server/world/civic/lifecycle';
import { initializeCivicFigures } from '#server/world/civic/travel';

function addPlayer(db: ReturnType<typeof openLeagueDatabase>) {
  const player = {
    ...generateRoster({ teamId: 'clock', seed: 1, style: 'balanced' }).lineup[0]!,
    age: 25,
  };
  db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)').run(
    player.id,
    'batter',
    JSON.stringify(player),
  );
  initializeReadiness(db, player.id);
  return player.id;
}

it('advances each world year once, freezes while disabled and rebases on resume', () => {
  using db = openLeagueDatabase();
  const id = addPlayer(db);
  db.exec('UPDATE world_time_state SET last_year=2020,tick=0');
  const now = Date.UTC(2022, 5, 1);
  inTransaction(db, () => processWorldTime(db, now));
  inTransaction(db, () => processWorldTime(db, now));
  inTransaction(db, () => processWorldTime(db, now));
  expect(readPlayerTime(db, id).age).toBe(27);
  expect(
    db.prepare('SELECT count(*) AS n FROM career_year_reviews WHERE person_id=?').get(id)?.n,
  ).toBe(2);
  setAgingEnabled(db, false, now);
  processWorldTime(db, Date.UTC(2025, 5, 1));
  expect(readPlayerTime(db, id).age).toBe(27);
  setAgingEnabled(db, true, Date.UTC(2025, 5, 1));
  processWorldTime(db, Date.UTC(2026, 5, 1));
  expect(readPlayerTime(db, id).age).toBe(28);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('rejects stale progression edits and keeps zero overrides and audit history', () => {
  using db = openLeagueDatabase();
  const id = addPlayer(db);
  const before = readPlayerTime(db, id);
  const input = { ...before, age: 35, overrides: { speed: 0 }, burdenOverride: 0 };
  const saved = inTransaction(db, () => savePlayerTime(db, id, input, 'admin'));
  expect(saved.age).toBe(35);
  expect(saved.skills.find(({ key }) => key === 'speed')?.override).toBe(0);
  expect(saved.burdenOverride).toBe(0);
  expect(() => inTransaction(db, () => savePlayerTime(db, id, input, 'admin'))).toThrow();
  expect(db.prepare('SELECT count(*) AS n FROM time_admin_audit').get()?.n).toBe(1);
});

it('preserves the original year of pending ticks across a pause and rebase', () => {
  using db = openLeagueDatabase();
  const id = addPlayer(db);
  db.exec('UPDATE world_time_state SET last_year=2020,tick=0');
  setAgingEnabled(db, false, Date.UTC(2021, 5, 1));
  setAgingEnabled(db, true, Date.UTC(2025, 5, 1));
  expect(projectedAge(db, id, 25, 2025)).toBe(26);
  processWorldTime(db, Date.UTC(2026, 5, 1));
  processWorldTime(db, Date.UTC(2026, 5, 1));
  expect(readPlayerTime(db, id).age).toBe(27);
  expect(
    db
      .prepare('SELECT world_year FROM career_year_reviews WHERE person_id=? ORDER BY world_year')
      .all(id)
      .map((r) => r.world_year),
  ).toEqual([2021, 2026]);
});

it('records empty civic months without reseeding a deliberately empty pool', () => {
  using db = openLeagueDatabase();
  const now = Date.now();
  initializeCivicFigures(db, 1, now);
  db.exec('DELETE FROM civic_figures; UPDATE world_settings SET civic_min=0,civic_max=0');
  initializeCivicFigures(db, 1, now);
  const month = civicMonth(now);
  db.prepare('UPDATE civic_lifecycle SET last_month=?').run(month - 1);
  advanceCivicPopulation(db, now);
  advanceCivicPopulation(db, now);
  expect(db.prepare('SELECT count(*) AS n FROM civic_figures').get()?.n).toBe(0);
  expect(db.prepare('SELECT count(*) AS n FROM civic_month_reviews').get()?.n).toBe(1);
});
