import { isFieldingError } from '#helpers/fielding-errors';
import type { FieldingPosition } from '#models/exhibition';
import type {
  ActiveFielders,
  BattingAppearance,
  BattingSide,
  DefensiveTouch,
  FieldingLine,
  GameBoxScore,
  GameAutomaticOutEvent,
  GameEvent,
  GamePitchEvent,
  IncidentDetail,
  PlateAppearanceEvent,
  RunnerPlayEvent,
} from '#models/game-result';

type StartingFielders = Readonly<Record<BattingSide, ActiveFielders>>;

function fieldingLine(playerId: string, position: FieldingLine['position'], started: boolean) {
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

type FieldingAccumulator = ReturnType<typeof fieldingLine> & { passedBalls?: number };
type CurrentFielders = ReadonlyMap<FieldingPosition, FieldingAccumulator>;
type StartingDesignatedHitters = Readonly<Record<BattingSide, readonly string[]>>;

export function createFieldingScorecard(
  starters: StartingFielders,
  designatedHitters: StartingDesignatedHitters = { away: [], home: [] },
) {
  const clubs = {
    away: new Map<string, ReturnType<typeof fieldingLine>>(),
    home: new Map<string, ReturnType<typeof fieldingLine>>(),
  };
  const clubsOnDefense = new Set<BattingSide>();

  function recordAutomaticOut({ batting, inning, fielders }: GameAutomaticOutEvent) {
    if (!fielders) throw new Error('Fielding scoring requires the defenders on the automatic out.');
    const side = batting === 'away' ? 'home' : 'away';
    const club = clubs[side];
    const starting = inning === 1 && !clubsOnDefense.has(side);
    clubsOnDefense.add(side);
    for (const [position, playerId] of Object.entries(fielders) as [FieldingPosition, string][]) {
      const key = `${position}/${playerId}`;
      const line =
        club.get(key) ??
        fieldingLine(playerId, position, starting && starters[side][position] === playerId);
      line.outs++;
      club.set(key, line);
    }
  }

  function recordDesignatedHitters(
    side: BattingSide,
    appearances: readonly BattingAppearance[] | undefined,
  ) {
    const club = clubs[side];
    for (const { playerId, roles } of appearances ?? []) {
      if (!roles.includes('DH')) continue;
      const key = `DH/${playerId}`;
      if (!club.has(key)) {
        club.set(key, fieldingLine(playerId, 'DH', designatedHitters[side].includes(playerId)));
      }
    }
  }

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

  function recordIncident(incident: IncidentDetail, fielders: ActiveFielders) {
    const side = incident.batting === 'away' ? 'home' : 'away';
    const club = clubs[side];
    const starting = incident.inning === 1 && !clubsOnDefense.has(side);
    clubsOnDefense.add(side);
    const outs = incident.actions.filter(
      (action) => action.type === 'out' && action.from !== 0,
    ).length;
    const current = new Map<FieldingPosition, FieldingAccumulator>();
    for (const [position, playerId] of Object.entries(fielders) as [FieldingPosition, string][]) {
      const key = `${position}/${playerId}`;
      const line =
        club.get(key) ??
        fieldingLine(playerId, position, starting && starters[side][position] === playerId);
      line.outs += outs;
      club.set(key, line);
      current.set(position, line);
    }
    const participants = new Set<FieldingPosition>();
    const retired = new Set<string>();
    creditTouches(current, incident.defense, participants, retired);
    if (retired.size !== outs) throw new Error('Incident fielding putouts must match runner outs.');
    if (incident.charge === 'passedBall') {
      const catcher = fielderAt(current, 'C');
      catcher.passedBalls = (catcher.passedBalls ?? 0) + 1;
    }
    if (incident.charge === 'throwingError' || incident.throwingError) {
      const fielder = incident.defense[0]?.fielder;
      if (!fielder) throw new Error('A throwing error requires the responsible defender.');
      fielderAt(current, fielder).errors++;
    }
    if (outs === 2) for (const position of participants) fielderAt(current, position).doublePlays++;
  }

  return { record, recordAutomaticOut, recordIncident, recordDesignatedHitters, lines };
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
  const strikeout = ordinaryStrikeout(play);
  if (strikeout) {
    fielderAt(current, 'C').putouts++;
    participants.add('C');
  }
  if (play && isFieldingError(play)) {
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

function ordinaryStrikeout(play?: PlateAppearanceEvent) {
  return play?.outcome === 'strikeout' && !play.uncaughtThirdStrike;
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
  designatedHitters: StartingDesignatedHitters = { away: [], home: [] },
): (box: GameBoxScore, event?: GameEvent) => GameBoxScore {
  if (!enabled) return (box) => box;
  const fielding = createFieldingScorecard(starters, designatedHitters);
  return (box, event) => {
    if (event?.pitch) fielding.record(event);
    if (event?.type === 'automaticOut') fielding.recordAutomaticOut(event);
    if (event?.incident) {
      if (!event.fielders) throw new Error('Incident fielding requires the recorded defenders.');
      fielding.recordIncident(uncreditedIncident(event.incident, event.play), event.fielders);
    }
    fielding.recordDesignatedHitters('away', box.away.battingOrder);
    fielding.recordDesignatedHitters('home', box.home.battingOrder);
    return {
      away: { ...box.away, fielding: fielding.lines('away') },
      home: { ...box.home, fielding: fielding.lines('home') },
    };
  };
}

function uncreditedIncident(incident: IncidentDetail, play?: PlateAppearanceEvent): IncidentDetail {
  if (!play) return incident;
  const retired = new Set(play.defense.flatMap(({ retires }) => (retires ? [retires] : [])));
  if (play.outcome === 'strikeout') retired.add(play.batterId);
  return {
    ...incident,
    actions: incident.actions.filter(
      (action) => action.type !== 'out' || !retired.has(action.runnerId),
    ),
    defense: incident.defense.filter(({ retires }) => !retires || !retired.has(retires)),
  };
}
