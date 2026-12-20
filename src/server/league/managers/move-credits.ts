import type { ExhibitionTeam, OpeningLineupChange } from '#models/exhibition';
import type { BattingSide, GameResult, SubstitutionReason } from '#models/game-result';

type CreditedResult = Pick<GameResult, 'forfeit' | 'substitutions'>;

const mandatoryReasons = new Set<SubstitutionReason>([
  'emergencyPitcher',
  'injuredPitcher',
  'injuredPositionPlayer',
  'ejectedPitcher',
  'ejectedPositionPlayer',
]);
const proceduralReasons = new Set<SubstitutionReason>(['reassignment', 'dhLost', 'pitcherSlot']);

export function isMandatoryManagerChange(reason: SubstitutionReason) {
  return mandatoryReasons.has(reason);
}

function finalOpeningChange(change: OpeningLineupChange, card: ExhibitionTeam) {
  if (change.position === 'P' && change.reason !== 'battingOrder')
    return change.player.id === card.startingPitcher.id;
  const slot = card.lineup.findIndex((player) => player.id === change.player.id);
  if (slot < 0 || card.lineup[slot].position !== change.position) return false;
  return change.battingSlot === undefined || change.battingSlot === slot + 1;
}

function countOpeningChanges(result: CreditedResult, card?: ExhibitionTeam) {
  let lineupChanges = 0,
    rotationChanges = 0,
    mandatoryChanges = 0;
  const seen = new Set<string>();
  if (!card || result.forfeit?.stage === 'pregame')
    return { lineupChanges, rotationChanges, mandatoryChanges };
  const openingSeason = card.managerStrategy?.plan.completedGames === 0;
  for (const change of card.openingChanges ?? []) {
    if (!finalOpeningChange(change, card)) continue;
    if (!creditOpeningChange(change, openingSeason)) continue;
    const key = JSON.stringify([
      change.reason,
      change.player.id,
      change.replaces?.id,
      change.position,
      change.battingSlot,
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (change.reason === 'injury' || change.reason === 'availability') mandatoryChanges++;
    else if (change.position === 'P' && change.reason !== 'battingOrder') rotationChanges++;
    else lineupChanges++;
  }
  return { lineupChanges, rotationChanges, mandatoryChanges };
}

function creditOpeningChange(change: OpeningLineupChange, openingSeason: boolean) {
  return !openingSeason || change.reason === 'injury' || change.reason === 'availability';
}

export function managerMoveCredits(
  result: CreditedResult,
  side: BattingSide,
  card?: ExhibitionTeam,
) {
  const opening = countOpeningChanges(result, card);
  let mandatoryChanges = opening.mandatoryChanges;
  let tacticalMoves = 0;
  if (result.forfeit?.stage !== 'pregame')
    for (const event of result.substitutions ?? []) {
      let doubleSwitch = false;
      for (const change of event.changes) {
        if (change.team !== side || change.incomingId === change.outgoingId) continue;
        if (isMandatoryManagerChange(change.reason)) mandatoryChanges++;
        else if (!proceduralReasons.has(change.reason)) {
          if (change.reason === 'doubleSwitch') doubleSwitch = true;
          else tacticalMoves++;
        }
      }
      if (doubleSwitch) tacticalMoves++;
    }
  return {
    lineupChanges: opening.lineupChanges,
    rotationChanges: opening.rotationChanges,
    openingChanges: opening.lineupChanges + opening.rotationChanges,
    tacticalMoves,
    mandatoryChanges,
  };
}
