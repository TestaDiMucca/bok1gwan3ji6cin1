import type {
  BattingLine,
  GameEvent,
  PlateAppearanceEvent,
  TeamBoxScore,
} from '#models/game-result';

export type HittingObservation = 'hit' | 'break' | 'neutral' | 'unknown';
export interface PlayerObservation {
  readonly hitting: HittingObservation;
  /** One result per game. An empty value means no relevant opportunity. */
  readonly reaching: '+' | '-' | '?' | '';
}

function isHit(play: PlateAppearanceEvent): boolean {
  return ['single', 'double', 'triple', 'homeRun'].includes(play.outcome);
}

function atBat(play: PlateAppearanceEvent): string {
  if (['walk', 'hitByPitch', 'sacrificeFly', 'sacrificeBunt'].includes(play.outcome)) return '';
  if (isHit(play) || play.outcome === 'reachedOnError') return '+';
  if (play.outcome === 'strikeout') return play.uncaughtThirdStrike?.batterReached ? '+' : '-';
  if (
    play.outcome === 'fieldersChoice' ||
    play.outcome === 'doublePlay' ||
    play.outcome === 'triplePlay'
  ) {
    const batter = play.runners.find((move) => move.playerId === play.batterId && move.from === 0);
    if (!batter) return '?';
    return batter.result !== 'out' || batter.to > 1 ? '+' : '-';
  }
  if (['groundout', 'flyout', 'lineout', 'popout', 'foulOut', 'infieldFly'].includes(play.outcome))
    return '-';
  return '?';
}

function batterId(play: PlateAppearanceEvent): string {
  return play.outcome === 'strikeout' ? (play.strikeoutBatterId ?? play.batterId) : play.batterId;
}

function ambiguousStrikeReach(play: PlateAppearanceEvent) {
  return (
    play.outcome === 'strikeout' &&
    play.uncaughtThirdStrike?.batterReached &&
    play.strikeoutBatterId &&
    play.strikeoutBatterId !== play.batterId
  );
}

export function plateAppearanceReachedBase(play: PlateAppearanceEvent) {
  return (
    ['walk', 'hitByPitch'].includes(play.outcome) ||
    (!ambiguousStrikeReach(play) && atBat(play) === '+')
  );
}

function fromPlays(
  line: BattingLine | undefined,
  plays: readonly PlateAppearanceEvent[],
  complete: boolean,
): PlayerObservation {
  if (
    !line ||
    !Number.isInteger(line.atBats) ||
    !Number.isInteger(line.hits) ||
    line.atBats < 0 ||
    line.hits < 0 ||
    line.hits > line.atBats
  )
    return { hitting: 'unknown', reaching: '?' };
  const abs = plays.map(atBat).join('');
  const matching =
    complete && abs.length === line.atBats && plays.filter(isHit).length === line.hits;
  const sacrificeFly = plays.some(({ outcome }) => outcome === 'sacrificeFly');
  const hitting: HittingObservation =
    line.hits > 0
      ? 'hit'
      : line.atBats > 0 || (matching && sacrificeFly)
        ? 'break'
        : matching
          ? 'neutral'
          : 'unknown';
  return { hitting, reaching: reachingObservation(line, plays, abs, matching) };
}

function reachingObservation(
  line: BattingLine,
  plays: readonly PlateAppearanceEvent[],
  abs: string,
  matching: boolean,
): PlayerObservation['reaching'] {
  const reached = line.hits > 0 || line.walks > 0 || plays.some(plateAppearanceReachedBase);
  if (reached) return '+';
  if (!matching || abs.includes('?')) return '?';
  return abs.includes('-') ? '-' : '';
}

export function playerObservations(
  box: TeamBoxScore,
  events: readonly GameEvent[],
  complete: boolean,
): Map<string, PlayerObservation> {
  const grouped = new Map<string, PlateAppearanceEvent[]>();
  const ambiguousReach = new Set<string>();
  for (const { play } of events) {
    if (!play) continue;
    const id = batterId(play);
    if (ambiguousStrikeReach(play) && play.strikeoutBatterId) {
      ambiguousReach.add(play.strikeoutBatterId);
      ambiguousReach.add(play.batterId);
    }
    const plays = grouped.get(id) ?? [];
    plays.push(play);
    grouped.set(id, plays);
  }
  const lines = new Map(box.batting.map((line) => [line.playerId, line]));
  const ids = new Set([...lines.keys(), ...grouped.keys(), ...ambiguousReach]);
  return new Map(
    [...ids].map((id) => {
      const observation = fromPlays(lines.get(id), grouped.get(id) ?? [], complete);
      return [
        id,
        ambiguousReach.has(id) && observation.reaching !== '+'
          ? { ...observation, reaching: '?' }
          : observation,
      ];
    }),
  );
}
