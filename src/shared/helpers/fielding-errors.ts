import type { PlateAppearanceEvent } from '#models/game-result';

export function isFieldingError(play: PlateAppearanceEvent) {
  return (
    play.outcome === 'reachedOnError' ||
    play.outcome === 'catcherInterference' ||
    Boolean(play.contact?.infieldFlyError || play.contact?.wallError || play.contact?.obstruction)
  );
}
