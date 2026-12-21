import type { DatabaseSync } from 'node:sqlite';
import type { TeamBoxScore } from '#models/game-result';
import type { PitchingEvidence } from '#models/league/manager-strategy';
import { observePitchers } from '#simulation/decisions/managers/strategy/rotation/evidence';

/** A bounded cold start is enough for policy evidence floors; later finals update the frozen evidence. */
export function initialPitchingEvidence(
  db: DatabaseSync,
  club: string,
  maximum: number,
  starts: number,
) {
  const rows = db
    .prepare(
      `SELECT r.box_score AS box,CASE WHEN g.home_team_id=? THEN 'home' ELSE 'away' END AS side
    FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
    WHERE r.counts_stats=1 AND (g.home_team_id=? OR g.away_team_id=?)
    ORDER BY r.completed_at DESC,g.scheduled_at DESC,g.id DESC LIMIT ?`,
    )
    .all(club, club, club, Math.min(50, maximum));
  let evidence: Readonly<Record<string, PitchingEvidence>> = {};
  for (const row of [...rows].reverse()) {
    const box = (JSON.parse(String(row.box)) as Record<string, TeamBoxScore>)[String(row.side)];
    evidence = observePitchers(evidence, box.pitchingAppearances ?? [], starts);
  }
  return evidence;
}
