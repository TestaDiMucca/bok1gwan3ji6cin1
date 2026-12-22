import type { DatabaseSync } from 'node:sqlite';
import type { Player } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';
import { quirkStrength } from '#simulation/differentiation/quirks';
import { knuckleballCareer } from '#data/player-development/knuckleball-career';

export function specialistCareerProtection(
  strength: number,
  outs: number,
  earnedRuns: number | null,
): number {
  if (
    outs < knuckleballCareer.minimumOuts ||
    earnedRuns === null ||
    (earnedRuns * 27) / outs > knuckleballCareer.maximumEra
  )
    return 0;
  return knuckleballCareer.retirementReduction * Math.max(0, Math.min(1, strength));
}

export function readSpecialistCareerProtection(
  db: DatabaseSync,
  player: Player,
  year: number,
): number {
  const strength = quirkStrength(player, 'kbSpecialist');
  if (!strength) return 0;
  const rows = db
    .prepare(
      `SELECT r.box_score, e.pitching_outs, e.club_id=g.home_team_id AS home
    FROM injury_game_exposure e JOIN league_game_results r ON r.game_id=e.game_id
    JOIN scheduled_games g ON g.id=e.game_id
    WHERE e.player_id=? AND e.world_year=? AND r.counts_stats=1
      AND g.phase='regular'`,
    )
    .all(player.id, year - 1);
  let outs = 0;
  let earnedRuns: number | null = 0;
  for (const row of rows) {
    const boxes = JSON.parse(String(row.box_score)) as Partial<
      Record<'home' | 'away', TeamBoxScore>
    >;
    const appearance = boxes[Number(row.home) ? 'home' : 'away']?.pitchingAppearances?.find(
      (line) => line.playerId === player.id,
    );
    if (!appearance) {
      if (Number(row.pitching_outs) > 0) return 0;
      continue;
    }
    outs += appearance.outs;
    earnedRuns =
      earnedRuns === null || appearance.details?.earnedRuns == null
        ? null
        : earnedRuns + appearance.details.earnedRuns;
  }
  return specialistCareerProtection(strength, outs, earnedRuns);
}
