import type { PlateAppearanceEvent } from '#models/game-result';

export function isFieldingError(play: PlateAppearanceEvent) {
  return play.outcome === 'reachedOnError' || Boolean(play.contact?.infieldFlyError);
}
