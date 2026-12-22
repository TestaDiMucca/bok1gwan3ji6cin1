import type { DatabaseSync } from 'node:sqlite';
import type { Position } from '#models/exhibition';
import { fieldingPositions } from '#server/baseball/league/game/starting-card';
import { seasonScoutingInputs } from '#server/baseball/league/scouting/season-inputs';
import { evaluateScouting } from '#server/baseball/league/scouting/valuation';
import type { PositionEvidence } from './policy.ts';

/** Read only ordinary-season evidence for the player's current assignment. */
export function developmentEvidence(db: DatabaseSync, season: string) {
  const incomplete = db
    .prepare(
      `SELECT 1 FROM season_schedule g JOIN league_game_results r ON r.game_id=g.id
    LEFT JOIN league_game_runs run ON run.game_id=g.id
    WHERE g.calendar_season_id=? AND g.phase='regular' AND r.counts_stats=1 AND run.game_id IS NULL LIMIT 1`,
    )
    .get(season);
  if (incomplete) return [];
  if (
    !db
      .prepare(
        `SELECT 1 FROM season_schedule g JOIN league_game_results r ON r.game_id=g.id
    WHERE g.calendar_season_id=? AND g.phase='regular' AND r.counts_stats=1 LIMIT 1`,
      )
      .get(season)
  )
    return [];
  const assignments = db
    .prepare(
      `SELECT p.id,p.player,p.revision,m.team_id AS team,
    (SELECT f.operation_key FROM farm_move_receipts f WHERE f.player_id=p.id
      AND f.source_season_id=s.id AND f.to_team_id=m.team_id AND f.completed_at=m.started_at
      AND f.reason='demotion' LIMIT 1) AS demotion
    FROM seasons s JOIN leagues l ON l.id=s.league_id AND l.competition_kind='ordinary'
    JOIN player_memberships m ON m.ended_at IS NULL
    JOIN players p ON p.id=m.player_id AND p.role='batter' AND p.retired=0 AND p.public_known=1
    JOIN teams t ON t.id=m.team_id JOIN divisions d ON d.id=t.division_id
    JOIN leagues current ON current.id=d.league_id
    WHERE s.id=? AND s.schedule_published=1
      AND NOT EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id AND n.number>s.number AND n.schedule_published=1)
      AND ((current.id=s.league_id AND EXISTS(
        SELECT 1 FROM season_clubs c WHERE c.season_id=s.id AND c.team_id=m.team_id
      )) OR (current.competition_kind='farm' AND EXISTS(
        SELECT 1 FROM farm_move_receipts f WHERE f.player_id=p.id AND f.source_season_id=s.id
          AND f.to_team_id=m.team_id AND f.completed_at=m.started_at AND f.reason='demotion')))
    ORDER BY p.id`,
    )
    .all(season);
  const inputs = seasonScoutingInputs(db, season);
  const evaluations = new Map(evaluateScouting(inputs).map((e) => [e.playerId, e.public]));
  const totals = new Map(inputs.map((p) => [p.playerId, p.totals]));
  return assignments.flatMap((row) => {
    const id = String(row.id);
    const profile = JSON.parse(String(row.player)) as import('#models/exhibition').LineupPlayer;
    const stats = totals.get(id);
    const evaluation = evaluations.get(id);
    const grade = evaluation?.total;
    if (
      !stats ||
      (profile.position !== 'DH' && !fieldingPositions.some((p) => p === profile.position)) ||
      (profile.throws !== 'left' && profile.throws !== 'right')
    )
      return [];
    const outs: Partial<Record<Position | 'P', number>> = {};
    for (const line of stats.fielding) outs[line.position] = line.outs;
    const evidence: PositionEvidence = {
      plateAppearances: stats.batting?.plateAppearances ?? 0,
      fieldingComplete: stats.fieldingAvailability === 'recorded',
      outs,
      designatedHitterStarts: stats.fielding
        .filter((line) => line.position === 'DH')
        .reduce((sum, line) => sum + line.starts, 0),
      battingGrade: evaluation?.batting.status === 'ready' ? evaluation.batting.grade : undefined,
    };
    return [
      {
        id,
        profile,
        throws: profile.throws,
        revision: Number(row.revision),
        team: String(row.team),
        demotion: row.demotion == null ? null : String(row.demotion),
        grade: grade?.status === 'ready' ? grade.grade : undefined,
        evidence,
      },
    ];
  });
}
