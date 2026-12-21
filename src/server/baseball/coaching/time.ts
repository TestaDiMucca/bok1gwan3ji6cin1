import type { DatabaseSync } from 'node:sqlite';
import { randomFor } from '#helpers/generation/selection';
import { managerRetirementRate } from '#server/baseball/players/time/career';

/** Coaches follow the manager age policy and retire only after their season ends. */
export function advanceCoachTime(db: DatabaseSync, year: number) {
  if (!db.prepare('SELECT aging_enabled FROM world_settings WHERE id=1').get()?.aging_enabled)
    return;
  const update = db.prepare(
    'UPDATE coaches SET age=?,last_year=?,retirement_pending=?,revision=revision+1 WHERE id=?',
  );
  for (const row of db
    .prepare(
      'SELECT id,age,last_year,retirement_pending FROM coaches WHERE retired=0 AND last_year<? ORDER BY id',
    )
    .all(year)) {
    let age = Number(row.age),
      pending = Boolean(row.retirement_pending);
    for (let y = Number(row.last_year) + 1; y <= year; y++) {
      age = Math.min(120, age + 1);
      pending ||= randomFor(0, `manager/retirement/${row.id}/${y}`)() < managerRetirementRate(age);
    }
    update.run(age, year, Number(pending), row.id);
  }
  finishCoachRetirements(db);
}

export function finishCoachRetirements(db: DatabaseSync) {
  if (!db.prepare('SELECT aging_enabled FROM world_settings WHERE id=1').get()?.aging_enabled)
    return;
  db.exec(`UPDATE coaches SET retired=1,retirement_pending=0,revision=revision+1 WHERE retirement_pending=1
    AND NOT EXISTS(SELECT 1 FROM coach_assignments a JOIN seasons s ON s.id=a.season_id
      LEFT JOIN season_playoffs p ON p.season_id=s.id WHERE a.coach_id=coaches.id AND a.ended_at IS NULL
      AND p.champion_team_id IS NULL AND s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id AND schedule_published=1))`);
  db.exec(`UPDATE coach_assignments SET ended_at=cast(unixepoch('subsec')*1000 AS INTEGER)
    WHERE ended_at IS NULL AND coach_id IN (SELECT id FROM coaches WHERE retired=1)`);
  db.exec(`UPDATE player_career_links SET career='retired' WHERE career='coach'
    AND player_id IN (SELECT source_player_id FROM coaches WHERE retired=1 AND source_player_id IS NOT NULL)`);
}
