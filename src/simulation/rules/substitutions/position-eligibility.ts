import type { LineupPlayer, Position } from '#models/exhibition';

export function canCover(player: LineupPlayer, position: Position): boolean {
  if (position === 'DH') return true;
  if (superUtilityCovers(player, position)) return true;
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

function superUtilityCovers(player: LineupPlayer, position: Position): boolean {
  if (
    !player.superUtilityActive ||
    !player.quirks?.some(({ key, strength }) => key === 'superUtility' && strength > 0)
  )
    return false;
  if (position === 'C') return true;
  if (player.throws === 'left')
    return position === '1B' || position === 'LF' || position === 'CF' || position === 'RF';
  return true;
}

/** Freeze this feature switch on player copies before any lineup decisions. */
export function activateSuperUtility<T extends LineupPlayer>(player: T, enabled: boolean): T {
  const active =
    enabled && player.quirks?.some(({ key, strength }) => key === 'superUtility' && strength > 0)
      ? true
      : undefined;
  return player.superUtilityActive === active ? player : { ...player, superUtilityActive: active };
}
