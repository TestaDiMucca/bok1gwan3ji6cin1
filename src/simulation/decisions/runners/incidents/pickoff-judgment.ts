import type { ExhibitionTeam } from '#models/exhibition';
import type { GameState } from '#simulation/rules/game-flow';
import { gamePlayers } from '#simulation/rules/assignments';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';

export function pickoffAttemptRate(
  state: GameState,
  defense: ExhibitionTeam,
  offense: ExhibitionTeam | undefined,
  baseline: number,
  scale?: number,
) {
  if (!scale || !offense) return baseline;
  const players = gamePlayers(offense);
  // Speed and reads raise the threat most at first base.
  const threats = state.bases.flatMap((id, index) => {
    const runner = players.find((player) => player.id === id);
    return runner
      ? [
          Math.max(
            -1,
            Math.min(
              1,
              boundedRating(runner.traits?.speed) * 0.7 + boundedRating(runner.traits?.reads) * 0.3,
            ),
          ) * (index === 0 ? 1 : 0.7),
        ]
      : [];
  });
  if (!threats.length) return baseline;
  const threat = Math.max(...threats);
  const delivery = boundedRating(defense.startingPitcher.pitchingProfile?.delivery);
  const leverage = Math.max(0, 1 - Math.abs(state.runs.home - state.runs.away) / 8);
  // Runner threat leads the adjustment. Delivery and leverage provide smaller changes.
  const adjustment = Math.max(-1, Math.min(1, threat * 0.65 + delivery * 0.2 + leverage * 0.15));
  return Math.max(0, Math.min(1, baseline * (1 + Math.min(1, Math.max(0, scale)) * adjustment)));
}
