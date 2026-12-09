import { exhibitionCopy as copy } from '#copy/en/exhibition';
import type { GameSubstitution } from '#models/game-result';

export function SubstitutionLog({
  changes,
  names,
}: {
  changes: readonly GameSubstitution[];
  names: ReadonlyMap<string, string>;
}) {
  return changes.map(({ incomingId, outgoingId, position, reason }, index) => (
    <div key={`${incomingId}-${index}`}>
      {incomingId === outgoingId
        ? copy.positionChange(names.get(incomingId) ?? incomingId, position)
        : copy.substitution(
            names.get(incomingId) ?? incomingId,
            names.get(outgoingId) ?? outgoingId,
            position,
          )}
      {reason === 'emergencyPitcher' && <> · {copy.emergencyPitching}</>}
      {reason === 'injuredPitcher' && <> · {copy.injuredPitching}</>}
      {reason === 'injuredPositionPlayer' && <> · {copy.injuryReplacement}</>}
      {reason === 'dhLost' && <> · {copy.lostDesignatedHitter}</>}
      {reason === 'doubleSwitch' && <> · {copy.doubleSwitch}</>}
    </div>
  ));
}
