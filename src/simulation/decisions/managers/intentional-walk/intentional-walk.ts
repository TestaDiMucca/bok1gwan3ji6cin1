import type { ExhibitionFixture, LineupPlayer } from '#models/exhibition';
import type { GameState } from '#simulation/rules/game-flow';
import type { V3Tuning } from '#simulation/models/v3-tuning';

function projection(player: LineupPlayer) {
  return (
    0.72 +
    (player.battingProfile?.contact ?? 0) * 0.076 +
    (player.traits?.reads ?? 0) * 0.016 +
    (player.battingProfile?.power ?? 0) * 0.075
  );
}

export function intentionalWalkDecision(
  state: GameState,
  fixture: ExhibitionFixture,
  tuning: V3Tuning['intentionalWalk'],
  draw: number,
) {
  if (
    !tuning ||
    state.inning < tuning.minimumInning ||
    state.bases[0] ||
    (!state.bases[1] && !state.bases[2]) ||
    Math.abs(state.runs.away - state.runs.home) > tuning.maximumMargin
  )
    return false;
  const offense = fixture[state.batting];
  const defense = fixture[state.batting === 'away' ? 'home' : 'away'];
  if (defense.managerAbsent) return false;
  const slot = state.nextBatter[state.batting];
  if (
    projection(offense.lineup[slot]) -
      projection(offense.lineup[(slot + 1) % offense.lineup.length]) <
    tuning.minimumAdvantage
  )
    return false;
  const careful = Math.max(0, Math.min(1, defense.intentionalWalkCareful ?? 0));
  return draw < Math.min(1, tuning.probability * (1 + careful * tuning.carefulBonus));
}
