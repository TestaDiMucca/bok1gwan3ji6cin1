import type { DatabaseSync } from 'node:sqlite';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { randomFor, randomInteger } from '#helpers/generation/selection';
import { reviewManagerYear, reviewPlayerYear, finishManagerRetirements } from './career.ts';
import { advanceCoachTime } from '#server/baseball/coaching/time';

// Bound each writer transaction so a resumed world can continue other work.
const batchSize = 100;

export function worldYear(now: number) {
  return Number(
    new Intl.DateTimeFormat('en', { timeZone: hostTimeZone(), year: 'numeric' }).format(now),
  );
}

/** Include earned ticks still waiting for the bounded writer at game preparation. */
export function projectedAge(db: DatabaseSync, id: string, age: number, year: number) {
  const row = db
    .prepare(
      `SELECT t.last_tick,s.tick,s.last_year,w.aging_enabled FROM player_time t
    CROSS JOIN world_time_state s CROSS JOIN world_settings w WHERE t.player_id=? AND s.id=1 AND w.id=1`,
    )
    .get(id);
  if (!row) return age;
  const pending = Math.max(0, Number(row.tick) - Number(row.last_tick));
  const unrecorded = row.aging_enabled ? Math.max(0, year - Number(row.last_year)) : 0;
  return Math.min(120, age + pending + unrecorded);
}

function advanceClock(db: DatabaseSync, now: number) {
  const year = worldYear(now);
  const state = db
    .prepare(
      `SELECT last_year,tick FROM world_time_state WHERE id=1
    AND (SELECT aging_enabled FROM world_settings WHERE id=1)=1`,
    )
    .get();
  if (!state || year <= Number(state.last_year)) return;
  const lastYear = Number(state.last_year);
  const tick = Number(state.tick);
  // Keep pending ticks tied to their original years across a pause and rebase.
  db.prepare('INSERT INTO world_time_ticks VALUES(?,?,?)').run(
    tick + 1,
    tick + year - lastYear,
    lastYear + 1,
  );
  db.prepare(
    `UPDATE world_time_state SET tick=tick+max(0,?-last_year),last_year=max(last_year,?)
    WHERE id=1 AND (SELECT aging_enabled FROM world_settings WHERE id=1)=1`,
  ).run(year, year);
}

/** Rebase on a setting change so disabled years do not accumulate. */
export function setAgingEnabled(db: DatabaseSync, enabled: boolean, now: number) {
  const current = Boolean(
    db.prepare('SELECT aging_enabled FROM world_settings WHERE id=1').get()?.aging_enabled,
  );
  if (current === enabled) return;
  if (current) {
    advanceClock(db, now);
    advanceCoachTime(db, worldYear(now));
  }
  if (enabled) db.prepare('UPDATE coaches SET last_year=? WHERE retired=0').run(worldYear(now));
  db.prepare('UPDATE world_time_state SET last_year=? WHERE id=1').run(worldYear(now));
  db.prepare('UPDATE world_settings SET aging_enabled=? WHERE id=1').run(Number(enabled));
}

export function processWorldTime(db: DatabaseSync, now: number) {
  advanceClock(db, now);
  advanceCoachTime(db, worldYear(now));
  if (!db.prepare('SELECT aging_enabled FROM world_settings WHERE id=1').get()?.aging_enabled)
    return;
  const state = db.prepare('SELECT tick,last_year FROM world_time_state WHERE id=1').get()!;
  const tick = Number(state.tick);
  const tickYear = db.prepare(
    'SELECT first_tick,first_year FROM world_time_ticks WHERE first_tick<=? AND last_tick>=?',
  );
  const yearAt = (next: number) => {
    const row = tickYear.get(next, next)!;
    return Number(row.first_year) + next - Number(row.first_tick);
  };
  const players = db
    .prepare(
      `SELECT t.player_id,t.last_tick,p.retired FROM player_time t JOIN players p ON p.id=t.player_id
    WHERE t.last_tick<? ORDER BY t.last_tick,t.player_id LIMIT ?`,
    )
    .all(tick, batchSize);
  const agePlayer = db.prepare(
    `UPDATE players SET player=json_set(player,'$.age',min(120,coalesce(json_extract(player,'$.age'),27)+1)),revision=revision+1 WHERE id=? RETURNING json_extract(player,'$.age') AS age`,
  );
  const markPlayer = db.prepare(
    'UPDATE player_time SET last_tick=?,revision=revision+1 WHERE player_id=?',
  );
  for (const row of players) {
    if (!row.retired) {
      const age = Number(agePlayer.get(row.player_id)!.age);
      reviewPlayerYear(db, String(row.player_id), age, yearAt(Number(row.last_tick) + 1));
    }
    markPlayer.run(row.retired ? tick : Number(row.last_tick) + 1, row.player_id);
  }
  const managers = db
    .prepare(
      `SELECT manager_id,age,last_tick,retired FROM manager_time
    WHERE last_tick<? ORDER BY last_tick,manager_id LIMIT ?`,
    )
    .all(tick, batchSize);
  const markManager = db.prepare(
    'UPDATE manager_time SET age=min(120,?+?),last_tick=? WHERE manager_id=? RETURNING age',
  );
  for (const row of managers) {
    const next = row.retired ? tick : Number(row.last_tick) + 1;
    const age = Number(
      markManager.get(
        row.age ?? initialManagerAge(String(row.manager_id)),
        row.retired ? 0 : 1,
        next,
        row.manager_id,
      )!.age,
    );
    if (!row.retired) reviewManagerYear(db, String(row.manager_id), age, yearAt(next));
  }
  finishManagerRetirements(db);
}

export function hasPendingWorldTime(db: DatabaseSync, now: number) {
  const row = db
    .prepare(
      `SELECT last_year,tick,(SELECT aging_enabled FROM world_settings WHERE id=1) AS enabled,
    EXISTS(SELECT 1 FROM player_time WHERE last_tick<s.tick) OR EXISTS(SELECT 1 FROM manager_time WHERE last_tick<s.tick) AS pending
    FROM world_time_state s WHERE id=1`,
    )
    .get();
  return Boolean(row && row.enabled && (row.pending || Number(row.last_year) < worldYear(now)));
}

/** Use a stable manager age when creating a new independent identity. */
export function initialManagerAge(id: string) {
  return randomInteger(randomFor(0, `manager/age/${id}`), 35, 65);
}
