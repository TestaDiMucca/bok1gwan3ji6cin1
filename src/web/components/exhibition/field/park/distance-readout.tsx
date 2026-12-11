import { modeledContactDistanceFeet, wallDistanceFeet } from '#helpers/parks/geometry';
import type { BattedBall } from '#models/game-result';
import type { FrozenParkContext } from '#models/park';
import { exhibitionCopy as copy } from '#copy/en/exhibition';

export function FlyBallDistance({
  contact,
  context,
}: {
  contact?: BattedBall;
  context?: FrozenParkContext;
}) {
  if (!contact || (contact.kind !== 'flyBall' && contact.kind !== 'lineDrive')) return null;
  return (
    <p className="field-distance">
      {copy.projectedDistance(Math.round(modeledContactDistanceFeet(contact, context)))}
      {context && (
        <span>
          {copy.directionalWallDistance(
            Math.round(wallDistanceFeet(context.wallDistances, contact)),
          )}
        </span>
      )}
    </p>
  );
}
