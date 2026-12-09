import type { ExhibitionTeam } from '#models/exhibition';
import type { BattingSide, GameResult, SubstitutionReason } from '#models/game-result';

const mandatoryReasons = new Set<SubstitutionReason>([
  'emergencyPitcher',
  'injuredPitcher',
  'injuredPositionPlayer',
]);
const proceduralReasons = new Set<SubstitutionReason>(['reassignment', 'dhLost', 'pitcherSlot']);

function countOpeningChanges(result: GameResult, card?: ExhibitionTeam) {
  if (result.forfeit?.stage === 'pregame') return { openingChanges: 0, mandatoryChanges: 0 };
  const changes = card?.openingChanges ?? [];
  const mandatoryChanges = changes.filter(
    ({ reason }) => reason === 'injury' || reason === 'availability',
  ).length;
  return { openingChanges: changes.length - mandatoryChanges, mandatoryChanges };
}

export function managerMoveCredits(result: GameResult, side: BattingSide, card?: ExhibitionTeam) {
  const opening = countOpeningChanges(result, card);
  let mandatoryChanges = opening.mandatoryChanges;
  let tacticalMoves = 0;
  let substitutions = 0;
  for (const event of result.substitutions ?? []) {
    let doubleSwitch = false;
    for (const change of event.changes) {
      if (change.team !== side || change.incomingId === change.outgoingId) continue;
      if (mandatoryReasons.has(change.reason)) mandatoryChanges++;
      else if (!proceduralReasons.has(change.reason)) {
        substitutions++;
        if (change.reason === 'doubleSwitch') doubleSwitch = true;
        else tacticalMoves++;
      }
    }
    if (doubleSwitch) tacticalMoves++;
  }
  return { openingChanges: opening.openingChanges, tacticalMoves, substitutions, mandatoryChanges };
}
