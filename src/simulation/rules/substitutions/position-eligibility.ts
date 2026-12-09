import type { LineupPlayer, Position } from '#models/exhibition';

export function canCover(player: LineupPlayer, position: Position): boolean {
  if (position === 'DH') return true;
  return (
    player.trainedPositions?.includes(position) ??
    (player.position === position || (player.secondaryPositions?.includes(position) ?? false))
  );
}

export function withTrainedPositions<T extends LineupPlayer>(player: T): T {
  if (player.trainedPositions !== undefined || player.position === 'P') return player;
  const positions = [player.position, ...(player.secondaryPositions ?? [])].filter(
    (position) => position !== 'DH',
  );
  return { ...player, trainedPositions: [...new Set(positions)] };
}
