import { gamePlayers } from '#helpers/game-players';
import type { ExhibitionTeam } from '#models/exhibition';
import type { GameEvent, GamePitchEvent, GamePosition, IncidentDetail } from '#models/game-result';
import { eligibleStealRunner } from '#simulation/decisions/stealing';

export function calibrationEventCounts() {
  return {
    takenPitchStealOpportunities: 0,
    stealSecondOpportunities: 0,
    stealThirdOpportunities: 0,
    stealSecondAttempts: 0,
    stealSecondFollowers: 0,
    stealThirdAttempts: 0,
    stealSecondSuccesses: 0,
    stealThirdSuccesses: 0,
    stealHomeAttempts: 0,
    stealHomeSuccesses: 0,
    heldStealThrows: 0,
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
    strikeThreeOpportunities: 0,
    uncaughtThirdReaches: 0,
    runnerOnLoosePitches: 0,
    runnerOnWildPitches: 0,
    runnerOnPassedBalls: 0,
    uncaughtThirdWildFailures: 0,
    uncaughtThirdPassedFailures: 0,
    automaticOuts: 0,
    intentionalPitches: 0,
    runnerOnBasePitches: 0,
    twoStrikePitches: 0,
    airAdvanceOpportunities: 0,
    coordinatedAirPlays: 0,
    airAdvanceAttempts: 0,
    airAdvanceSuccesses: 0,
    tagOuts: 0,
    forceOuts: 0,
    infieldFlyCalls: 0,
    droppedInfieldFlies: 0,
    triplePlays: 0,
    retouchAppeals: 0,
    missedBaseAppeals: 0,
    batterInterferences: 0,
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
  if (event.incident) recordIncidentCounts(counts, before, event.incident);
  if (!event.pitch) return;
  counts.pitches++;
  counts.intentionalPitches += Number(Boolean(event.pitch.intentional));
  if (!event.pitch.intentional) {
    counts.runnerOnBasePitches += Number(before.bases.some(Boolean));
    counts.twoStrikePitches += Number(event.pitch.countBefore.strikes === 2);
  }
  counts.knuckleballs += Number(event.pitch.kind === 'knuckleball');
  const opportunity = stealOpportunity(before, event, offense);
  counts.takenPitchStealOpportunities += Number(Boolean(opportunity));
  counts.stealSecondOpportunities += Number(opportunity === 1);
  counts.stealThirdOpportunities += Number(opportunity === 2);
  counts.strikeThreeOpportunities += Number(event.play?.outcome === 'strikeout');
  recordStealCounts(counts, event);
  if (event.contact && event.pitch.outcome === 'inPlay') {
    counts.fairContacts++;
    counts.groundBalls += Number(event.contact.kind === 'groundBall');
  }
  const play = event.play;
  if (play?.uncaughtThirdStrike?.homeStealRunnerId) {
    counts.stealHomeAttempts++;
    counts.stealHomeSuccesses++;
    counts.stealAttempts++;
    counts.stolenBases++;
  }
  if (play) recordLiveBallCounts(counts, before, play);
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

function recordLiveBallCounts(
  counts: CalibrationEventCounts,
  before: GamePosition,
  play: NonNullable<GamePitchEvent['play']>,
) {
  const eligibleAir =
    before.outs < 2 &&
    Boolean(play.contact && play.contact.kind !== 'groundBall') &&
    ['flyout', 'lineout', 'foulOut', 'sacrificeFly', 'infieldFly'].includes(play.outcome);
  if (eligibleAir) counts.airAdvanceOpportunities += Number(before.bases.some(Boolean));
  counts.infieldFlyCalls += Number(play.outcome === 'infieldFly');
  counts.droppedInfieldFlies += Number(
    play.outcome === 'infieldFly' && Boolean(play.contact?.infieldFlyDropped),
  );
  counts.triplePlays += Number(play.outcome === 'triplePlay');
  counts.batterInterferences += Number(play.outcome === 'batterInterference');
  counts.forceOuts +=
    play.actions?.filter((action) => action.type === 'out' && action.kind === 'force').length ?? 0;
  if (!play.liveBallRulings) {
    if (eligibleAir)
      for (const runner of play.runners) {
        if (runner.from === 0) continue;
        counts.airAdvanceAttempts++;
        counts.airAdvanceSuccesses += Number(runner.result !== 'out');
        counts.tagOuts += Number(runner.result === 'out');
      }
    return;
  }
  counts.coordinatedAirPlays += Number(
    play.liveBallRulings.some(({ kind }) => kind === 'firstTouch'),
  );
  for (const ruling of play.liveBallRulings) {
    if (ruling.kind === 'baseTouch' && before.bases.includes(ruling.playerId)) {
      counts.airAdvanceAttempts++;
      counts.airAdvanceSuccesses++;
    }
    if (ruling.kind === 'tag') {
      counts.airAdvanceAttempts++;
      counts.tagOuts++;
    }
    if (ruling.kind === 'appeal') {
      counts.retouchAppeals += Number(ruling.reason === 'retouch');
      counts.missedBaseAppeals += Number(ruling.reason === 'missedBase');
    }
  }
}

function recordIncidentCounts(
  counts: CalibrationEventCounts,
  before: GamePosition,
  incident: IncidentDetail,
) {
  if (incident.kind === 'obstruction') return;
  if (incident.kind === 'stealHome' || incident.homeStealRunnerId) {
    const safe = incident.actions.some(
      ({ type, runnerId }) =>
        type === 'advance' &&
        (!incident.homeStealRunnerId || runnerId === incident.homeStealRunnerId),
    );
    counts.stealHomeAttempts++;
    counts.stealHomeSuccesses += Number(safe);
    counts.stealAttempts++;
    counts.stolenBases += Number(safe);
    counts.caughtStealing += Number(!safe);
    if (incident.kind === 'stealHome') return;
  }
  const key = {
    pickoff: 'pickoffAttempts',
    pickoffError: 'pickoffErrors',
    balk: 'balks',
    wildPitch: 'wildPitches',
    passedBall: 'passedBalls',
    uncaughtThirdStrike: 'uncaughtThirdStrikes',
  } as const;
  counts[key[incident.kind]]++;
  if (incident.kind === 'pickoff' || incident.kind === 'pickoffError') {
    if (incident.kind === 'pickoffError') counts.pickoffAttempts++;
    counts.pickoffOuts += incident.actions.filter(({ type }) => type === 'out').length;
  }
  if (incident.kind === 'uncaughtThirdStrike') {
    counts.wildPitches += Number(incident.charge === 'wildPitch');
    counts.passedBalls += Number(incident.charge === 'passedBall');
    counts.uncaughtThirdReaches += Number(Boolean(incident.batterReached));
    const failure = incident.uncaughtThirdFailure ?? incident.charge;
    counts.uncaughtThirdWildFailures += Number(failure === 'wildPitch');
    counts.uncaughtThirdPassedFailures += Number(failure === 'passedBall');
  }
  const charge = incident.kind === 'uncaughtThirdStrike' ? incident.charge : incident.kind;
  if (before.bases.some(Boolean)) {
    counts.runnerOnWildPitches += Number(charge === 'wildPitch');
    counts.runnerOnPassedBalls += Number(charge === 'passedBall');
    counts.runnerOnLoosePitches += Number(charge === 'wildPitch' || charge === 'passedBall');
  }
}

function recordStealCounts(counts: CalibrationEventCounts, event: GamePitchEvent) {
  for (const [index, steal] of [event.runnerPlay, ...(event.runnerPlays ?? [])].entries()) {
    if (!steal) continue;
    counts.stealAttempts++;
    counts.stolenBases += Number(steal.outcome === 'stolenBase');
    counts.caughtStealing += Number(steal.outcome === 'caughtStealing');
    counts.heldStealThrows += Number(!steal.thrown);
    if (steal.from === 1) {
      counts.stealSecondAttempts++;
      counts.stealSecondFollowers += Number(index > 0);
      counts.stealSecondSuccesses += Number(steal.outcome === 'stolenBase');
    } else {
      counts.stealThirdAttempts++;
      counts.stealThirdSuccesses += Number(steal.outcome === 'stolenBase');
    }
  }
}

function stealOpportunity(before: GamePosition, event: GamePitchEvent, offense: ExhibitionTeam) {
  const taken = event.pitch.outcome === 'ball' || event.pitch.outcome === 'calledStrike';
  const runner = eligibleStealRunner(before.bases);
  if (!taken || !runner || !gamePlayers(offense).some(({ id }) => id === runner.runnerId))
    return undefined;
  return runner.from;
}
