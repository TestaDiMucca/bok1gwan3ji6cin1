import type { PlayerAppearance } from '#models/artwork';
import type { ExhibitionTeam, Player, LineupPlayer } from '#models/exhibition';
import type { PlayerCardData } from '#models/player-directory';

export function gamePlayerCard(
  player: Player & Partial<Pick<LineupPlayer, 'position' | 'secondaryPositions'>>,
  team: ExhibitionTeam,
  appearance?: PlayerAppearance,
): PlayerCardData {
  const positions = [
    player.position ?? 'P',
    ...(player.secondaryPositions ?? []),
    player.twoWay && (player.twoWay.role === 'pitcher' ? 'P' : player.twoWay.position),
  ].filter((position): position is string => Boolean(position));
  return {
    id: player.id,
    name: player.name,
    firstName: player.firstName,
    lastName: player.lastName,
    nickname: player.nickname,
    positions: [...new Set(positions)],
    artwork: player.portrait,
    height: player.height,
    weight: player.weight,
    ...appearance,
    team,
  };
}
