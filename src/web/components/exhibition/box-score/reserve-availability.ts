import type { ExhibitionTeam } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';

export function availableSubstitutes(team: ExhibitionTeam, score: TeamBoxScore) {
  const used = new Set([
    ...score.batting.map(({ playerId }) => playerId),
    ...(score.battingOrder?.map(({ playerId }) => playerId) ?? []),
    ...(score.pitchingAppearances?.map(({ playerId }) => playerId) ?? []),
    ...(score.fielding?.map(({ playerId }) => playerId) ?? []),
  ]);
  return {
    bench: (team.available?.bench ?? []).filter(({ id }) => !used.has(id)),
    relief: (team.available?.relief ?? []).filter(({ id }) => !used.has(id)),
  };
}
