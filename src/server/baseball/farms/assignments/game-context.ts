import type { DatabaseSync } from 'node:sqlite';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { defaultLeagueRules } from '#data/generation/league-defaults';
import { recentPitching } from '#server/baseball/league/workload/recent-pitching';
import { readRotationWorkload, canStart } from '#server/baseball/league/workload/rotation-workload';
import type { SimulationTuning } from '#simulation/models/tuning';

export function assignmentGameContext(db: DatabaseSync, teamId: string, now: number) {
  const season = db
    .prepare(
      `SELECT s.id,s.rules,s.tuning_profile AS tuning,s.scheduling_mode AS mode FROM teams t
     JOIN divisions d ON d.id=t.division_id JOIN seasons s ON s.league_id=d.league_id
     WHERE t.id=? AND s.schedule_published=1 ORDER BY s.number DESC LIMIT 1`,
    )
    .get(teamId);
  const profile = (season?.tuning ??
    currentSeasonEngine.tuningProfile) as keyof typeof leagueTuningProfiles;
  const tuning: SimulationTuning = leagueTuningProfiles[profile];
  const policy = tuning.lineup?.rotation;
  const rules = season ? JSON.parse(String(season.rules)) : defaultLeagueRules;
  const workload = policy
    ? readRotationWorkload(
        db,
        teamId,
        String(season?.id ?? ''),
        policy,
        season?.mode === 'real-time' ? now : undefined,
      )
    : undefined;
  return {
    dh: rules.designatedHitter !== false,
    recent: recentPitching(db, teamId),
    workload,
    rested: (id: string) => !workload || canStart(id, workload),
  };
}
