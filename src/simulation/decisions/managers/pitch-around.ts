import type { ExhibitionTeam, LineupPlayer } from '#models/exhibition';
import type { ArsenalJudgment } from '#simulation/models/arsenal-judgment';
import type { GameState } from '#simulation/rules/game-flow';
import { battingOrder } from '#simulation/rules/assignments';
import { oppositionCoach } from '#simulation/decisions/opposition';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import { batterAt } from '#simulation/rules/assignments';

function threat(player: LineupPlayer) {
  // Contact and power dominate the estimate of a hitter's offensive threat.
  return (
    0.72 +
    0.076 * boundedRating(player.battingProfile?.contact) +
    0.075 * boundedRating(player.battingProfile?.power) +
    0.016 * boundedRating(player.traits?.reads)
  );
}

/** Bias intent only when the next hitter offers a safer matchup. */
export function pitchAround(
  state: GameState,
  offense: ExhibitionTeam,
  defense: ExhibitionTeam,
  batter: LineupPlayer,
  policy?: ArsenalJudgment,
) {
  if (!policy || state.bases.every(Boolean)) return 0;
  const size = battingOrder(offense).length;
  const next = batterAt(offense, (state.nextBatter[state.batting] + 1) % size);
  if (!next) return 0;
  const advantage = threat(batter) - threat(next);
  if (advantage < policy.threatAdvantage) return 0;
  const lead = Math.abs(state.runs.home - state.runs.away);
  // Favor close, late situations with runners on base and two outs.
  const leverage =
    Math.max(0, 1 - lead / 8) *
    (state.inning >= 6 ? 1 : 0.65) *
    (state.outs === 2 ? 1 : 0.8) *
    (state.bases.some(Boolean) ? 1 : 0.45);
  const coach = oppositionCoach(defense, 'pitching').strength;
  const manager = defense.managerAbsent
    ? 0
    : boundedRating(defense.managerStrategy?.traits?.tactics);
  return Math.min(
    policy.aroundStrike,
    Math.max(0, policy.aroundStrike * leverage * (1 + 0.2 * coach + 0.2 * manager)),
  );
}
