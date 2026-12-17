import { gamePlayers } from '#helpers/game-players';
import type { ExhibitionTeam } from '#models/exhibition';
import type { GameEvent, GamePitchEvent, GamePosition } from '#models/game-result';

export function calibrationEventCounts() {
  return {
    takenPitchStealOpportunities: 0,
    stealAttempts: 0,
    stolenBases: 0,
    groundBalls: 0,
    fairContacts: 0,
    rispAtBats: 0,
    rispHits: 0,
    knuckleballs: 0,
    pitches: 0,
    caughtStealing: 0,
    pickoffAttempts: 0,
    pickoffOuts: 0,
    pickoffErrors: 0,
    balks: 0,
    wildPitches: 0,
    passedBalls: 0,
    uncaughtThirdStrikes: 0,
    automaticOuts: 0,
    intentionalPitches: 0,
    runnerOnBasePitches: 0,
    twoStrikePitches: 0,
  };
}
export type CalibrationEventCounts = ReturnType<typeof calibrationEventCounts>;

export function recordCalibrationEvent(
  counts: CalibrationEventCounts,
  before: GamePosition,
  event: GameEvent,
  offense: ExhibitionTeam,
) {
  counts.automaticOuts += Number(event.type === 'automaticOut');
  if (event.incident) {
    const key = {
      pickoff: 'pickoffAttempts',
      pickoffError: 'pickoffErrors',
      balk: 'balks',
      wildPitch: 'wildPitches',
      passedBall: 'passedBalls',
      uncaughtThirdStrike: 'uncaughtThirdStrikes',
    } as const;
    counts[key[event.incident.kind]]++;
    if (event.incident.kind === 'pickoff' || event.incident.kind === 'pickoffError') {
      if (event.incident.kind === 'pickoffError') counts.pickoffAttempts++;
      counts.pickoffOuts += event.incident.actions.filter(({ type }) => type === 'out').length;
    }
    if (event.incident.kind === 'uncaughtThirdStrike') {
      counts.wildPitches += Number(event.incident.charge === 'wildPitch');
      counts.passedBalls += Number(event.incident.charge === 'passedBall');
    }
  }
  if (!event.pitch) return;
  counts.pitches++;
  counts.intentionalPitches += Number(Boolean(event.pitch.intentional));
  if (!event.pitch.intentional) {
    counts.runnerOnBasePitches += Number(before.bases.some(Boolean));
    counts.twoStrikePitches += Number(event.pitch.countBefore.strikes === 2);
  }
  counts.knuckleballs += Number(event.pitch.kind === 'knuckleball');
  counts.takenPitchStealOpportunities += Number(stealOpportunity(before, event, offense));
  for (const steal of [event.runnerPlay, ...(event.runnerPlays ?? [])]) {
    if (!steal) continue;
    counts.stealAttempts++;
    counts.stolenBases += Number(steal.outcome === 'stolenBase');
    counts.caughtStealing += Number(steal.outcome === 'caughtStealing');
  }
  if (event.contact && event.pitch.outcome === 'inPlay') {
    counts.fairContacts++;
    counts.groundBalls += Number(event.contact.kind === 'groundBall');
  }
  const play = event.play;
  if (!play || (!before.bases[1] && !before.bases[2])) return;
  if (
    play.outcome === 'walk' ||
    play.outcome === 'hitByPitch' ||
    play.outcome === 'sacrificeFly' ||
    play.outcome === 'sacrificeBunt'
  )
    return;
  counts.rispAtBats++;
  counts.rispHits += Number(['single', 'double', 'triple', 'homeRun'].includes(play.outcome));
}

function stealOpportunity(before: GamePosition, event: GamePitchEvent, offense: ExhibitionTeam) {
  const taken =
    !event.pitch.intentional &&
    (event.pitch.outcome === 'ball' || event.pitch.outcome === 'calledStrike');
  const [first, second, third] = before.bases;
  const runnerId = second && !third ? second : first && !second ? first : undefined;
  return Boolean(taken && runnerId && gamePlayers(offense).some(({ id }) => id === runnerId));
}
