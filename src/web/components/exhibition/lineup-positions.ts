import { continuousBattingOrder } from '#helpers/game-players';
import type { ExhibitionTeam } from '#models/exhibition';
import type { BattingRole } from '#models/game-result';

export function startingLineupRows(team: ExhibitionTeam) {
  const continuous = continuousBattingOrder(team);
  if (continuous)
    return continuous.map(({ player, position }) => ({
      player,
      position: position === 'DH' ? 'EH' : position,
      secondaryPositions: [],
    }));
  return team.lineup.map((player) => ({
    player,
    position: player.position,
    secondaryPositions: player.secondaryPositions ?? [],
  }));
}

export function displayBattingRole(role: BattingRole, continuous: boolean) {
  return continuous && role === 'DH' ? 'EH' : role;
}
