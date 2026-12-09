import type { FieldingPosition } from '#models/exhibition';
import type {
  ActiveFielders,
  BattingSide,
  DefensiveTouch,
  FieldingLine,
  GameBoxScore,
  GamePitchEvent,
  PlateAppearanceEvent,
  RunnerPlayEvent,
} from '#models/game-result';

type StartingFielders = Readonly<Record<BattingSide, ActiveFielders>>;

function fieldingLine(playerId: string, position: FieldingPosition, started: boolean) {
  return {
    playerId,
    position,
    games: 1,
    starts: Number(started),
    outs: 0,
    putouts: 0,
    assists: 0,
    errors: 0,
    doublePlays: 0,
  };
}

type CurrentFielders = ReadonlyMap<FieldingPosition, ReturnType<typeof fieldingLine>>;

export function createFieldingScorecard(starters: StartingFielders) {
  const clubs = {
    away: new Map<string, ReturnType<typeof fieldingLine>>(),
    home: new Map<string, ReturnType<typeof fieldingLine>>(),
  };
  const clubsOnDefense = new Set<BattingSide>();

  function record({ batting, inning, fielders, play, runnerPlay }: GamePitchEvent) {
    if (!fielders)
      throw new Error('Fielding scoring requires the defenders on the recorded pitch.');
    const side = batting === 'away' ? 'home' : 'away';
    const club = clubs[side];
    const starting = inning === 1 && !clubsOnDefense.has(side);
    clubsOnDefense.add(side);
    const outs = (play?.outsRecorded ?? 0) + Number(runnerPlay?.outcome === 'caughtStealing');
    const current = new Map<FieldingPosition, ReturnType<typeof fieldingLine>>();
    for (const [position, playerId] of Object.entries(fielders) as [FieldingPosition, string][]) {
      const key = `${position}/${playerId}`;
      const line =
        club.get(key) ??
        fieldingLine(playerId, position, starting && starters[side][position] === playerId);
      line.outs += outs;
      club.set(key, line);
      current.set(position, line);
    }

    recordPlay(current, outs, play, runnerPlay);
  }

  function lines(side: BattingSide): FieldingLine[] {
    return [...clubs[side].values()].map((line) => ({ ...line }));
  }

  return { record, lines };
}

function recordPlay(
  current: CurrentFielders,
  outs: number,
  play?: PlateAppearanceEvent,
  runnerPlay?: RunnerPlayEvent,
) {
  const participants = new Set<FieldingPosition>();
  const retired = new Set<string>();
  creditTouches(current, play?.defense ?? [], participants, retired);
  creditTouches(current, runnerPlay?.defense ?? [], participants, retired);
  const strikeout = play?.outcome === 'strikeout';
  if (strikeout) {
    fielderAt(current, 'C').putouts++;
    participants.add('C');
  }
  if (play?.outcome === 'reachedOnError') {
    const position = play.contact?.fielding?.fielder;
    if (!position) throw new Error('A fielding error requires the responsible defender.');
    fielderAt(current, position).errors++;
  }
  if (retired.size + Number(strikeout) !== outs)
    throw new Error('Fielding putouts must match the recorded outs.');
  if (outs === 2) {
    for (const position of participants) fielderAt(current, position).doublePlays++;
  }
}

function creditTouches(
  current: CurrentFielders,
  touches: readonly DefensiveTouch[],
  participants: Set<FieldingPosition>,
  retired: Set<string>,
) {
  const handlers = new Set<FieldingPosition>();

  for (const { fielder, retires } of touches) {
    if (retires !== undefined) {
      if (retired.has(retires)) continue;
      fielderAt(current, fielder).putouts++;
      retired.add(retires);
      participants.add(fielder);
      // Only the throws leading to this out receive assists. The putout fielder can then start a new throw.
      for (const passer of handlers) {
        if (passer === fielder) continue;
        fielderAt(current, passer).assists++;
        participants.add(passer);
      }
      handlers.clear();
    }
    handlers.add(fielder);
  }
}

function fielderAt(current: CurrentFielders, position: FieldingPosition) {
  const line = current.get(position);
  if (!line) throw new Error(`No defender recorded at ${position}.`);
  return line;
}

export function fieldingBoxScore(
  enabled: boolean | undefined,
  starters: StartingFielders,
): (box: GameBoxScore, event?: GamePitchEvent) => GameBoxScore {
  if (!enabled) return (box) => box;
  const fielding = createFieldingScorecard(starters);
  return (box, event) => {
    if (event) fielding.record(event);
    return {
      away: { ...box.away, fielding: fielding.lines('away') },
      home: { ...box.home, fielding: fielding.lines('home') },
    };
  };
}
