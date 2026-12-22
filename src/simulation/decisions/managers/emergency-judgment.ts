import { randomFor } from '#helpers/generation/selection';
import type { ExhibitionTeam, LineupPlayer } from '#models/exhibition';
import type { GameState } from '#simulation/rules/game-flow';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import { oppositionCoach } from '#simulation/decisions/opposition';
import { managerQuirkStrength } from './personalities/policy.ts';

export function emergencyCandidateValue(
  player: LineupPlayer,
  team: ExhibitionTeam,
  close: boolean,
  seed: number,
) {
  const arm = boundedRating(player.fieldingProfile?.arm);
  const reads = boundedRating(player.traits?.reads);
  const coach = oppositionCoach(team, 'pitching').strength;
  const manager = team.managerAbsent ? 0 : boundedRating(team.managerStrategy?.traits?.tactics);
  // Add bounded uncertainty to the manager's estimate of an unfamiliar pitcher.
  const noise = (randomFor(seed, `emergency-evaluation-v1/${player.id}`)() * 2 - 1) * 0.35;
  const evidence =
    player.twoWay?.role === 'pitcher'
      ? boundedRating(player.twoWay.pitchingProfile.command) * 0.25
      : 0;
  // Give run prevention more weight when the score is close.
  return (
    (arm * 0.55 + reads * 0.2 + noise + evidence + coach * arm * 0.1 + manager * reads * 0.1) *
    (close ? 5 : 1)
  );
}

export function reducedEffort(
  state: GameState,
  team: ExhibitionTeam,
  playerId: string,
  seed: number,
  workload: number,
  fieldingPitches = 0,
) {
  const margin = Math.abs(state.runs.home - state.runs.away);
  if (margin <= 2) return 0;
  const careful = team.managerAbsent ? 0 : managerQuirkStrength(team.managerQuirks, 'careful');
  // A long defensive game also gives the position player a reason to conserve effort.
  const heavy = Math.min(1, Math.max(0, (workload - 15) / 20, (fieldingPitches - 80) / 100));
  // Heavy workloads and Careful increase the chance of a reduced-effort instruction.
  const chance = Math.min(0.95, 0.08 + (margin >= 6 ? 0.18 : 0) + heavy * 0.18 + careful * 0.45);
  const draw = randomFor(
    seed,
    `emergency-effort-v1/${playerId}/${state.inning}/${state.outs}/${state.batting}/${state.nextBatter[state.batting]}`,
  );
  return draw() < chance ? (0.33 + 0.67 * careful) * (0.5 + 0.5 * draw()) : 0;
}
