import type {
  BattingSide,
  GameEvent,
  GamePosition,
  GameResult,
  PlateAppearanceEvent,
} from '#models/game-result';
import { isHit } from '#simulation/rules/play-resolution';

type BattingCounts = { lob: number; rispHits: number; rispAb: number; ph: number };
interface SideCounts {
  batting: Record<string, BattingCounts>;
  pitching: Record<string, { gf: number }>;
}
export type SituationalStats = Record<BattingSide, SideCounts>;

const emptySide = (): SideCounts => ({ batting: {}, pitching: {} });
const emptyBatting = (): BattingCounts => ({ lob: 0, rispHits: 0, rispAb: 0, ph: 0 });

/** Uses the recorded position at each pitch; it never changes a game's score. */
export function createSituationalTracker() {
  const sides = { away: emptySide(), home: emptySide() };
  const lastPitcher: Partial<Record<BattingSide, string>> = {};
  const pinchHitters = new Set<string>();
  function record(event: GameEvent, before: GamePosition, after: GamePosition) {
    void after;
    for (const change of event.substitutions ?? []) {
      if (change.position === 'PH') pinchHitters.add(change.incomingId);
      else if (change.reason !== 'reassignment') pinchHitters.delete(change.outgoingId);
    }
    const fielding = event.batting === 'away' ? 'home' : 'away';
    if (event.pitcherId && (event.pitch || event.incident)) lastPitcher[fielding] = event.pitcherId;
    const play = event.play;
    if (!play) return;
    const counts = (sides[event.batting].batting[play.batterId] ??= emptyBatting());
    counts.ph += Number(pinchHitters.delete(play.batterId));
    if (before.bases[1] || before.bases[2]) {
      counts.rispHits += Number(isHit(play.outcome));
      counts.rispAb += Number(isAtBat(play));
    }
    if (batterOut(play)) counts.lob += runnersRemaining(play, before, event);
  }
  function finish(result: GameResult) {
    for (const side of ['away', 'home'] as const) {
      for (const line of result[side].batting)
        sides[side].batting[line.playerId] ??= emptyBatting();
      for (const line of result[side].pitchingAppearances ?? []) {
        sides[side].pitching[line.playerId] = {
          gf: Number(!line.started && line.playerId === lastPitcher[side]),
        };
      }
    }
    return sides;
  }
  return { record, finish };
}

function isAtBat(play: PlateAppearanceEvent) {
  return !['walk', 'hitByPitch', 'sacrificeBunt', 'sacrificeFly'].includes(play.outcome);
}

function batterOut(play: PlateAppearanceEvent) {
  const batter = play.runners.find(({ playerId }) => playerId === play.batterId);
  if (batter) return batter.result === 'out';
  if (play.uncaughtThirdStrike?.batterReached) return false;
  return [
    'strikeout',
    'groundout',
    'flyout',
    'lineout',
    'popout',
    'foulOut',
    'infieldFly',
    'sacrificeFly',
    'sacrificeBunt',
  ].includes(play.outcome);
}

function runnersRemaining(play: PlateAppearanceEvent, before: GamePosition, event: GameEvent) {
  const remaining = new Set(before.bases.filter((id): id is string => id !== null));
  for (const change of event.substitutions ?? []) {
    if (
      change.team === event.batting &&
      change.position === 'PR' &&
      remaining.delete(change.outgoingId)
    )
      remaining.add(change.incomingId);
  }
  for (const runner of play.runners) {
    if (runner.result === 'out' || runner.result === 'run') remaining.delete(runner.playerId);
  }
  for (const id of play.scoredPlayerIds) remaining.delete(id);
  return remaining.size;
}
