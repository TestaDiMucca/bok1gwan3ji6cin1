import { fieldingEvidence } from '#helpers/fielding-evidence';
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

function baseFieldingLine(playerId: string, position: FieldingLine['position'], started: boolean) {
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

type FieldingAccumulator = ReturnType<typeof baseFieldingLine> & {
  passedBalls?: number;
  opportunities?: {
    version: 1;
    count: number;
    expectedOuts: number;
    outs: number;
    chances: number;
    errors: number;
  };
  stolenBasesAllowed?: number;
  catcherCaughtStealing?: number;
};
function fieldingLine(
  playerId: string,
  position: FieldingLine['position'],
  started: boolean,
): FieldingAccumulator {
  return baseFieldingLine(playerId, position, started);
}
type CurrentFielders = ReadonlyMap<FieldingPosition, FieldingAccumulator>;
type StartingDesignatedHitters = Readonly<Record<BattingSide, readonly string[]>>;

export function createFieldingScorecard(
  starters: StartingFielders,
  designatedHitters: StartingDesignatedHitters = { away: [], home: [] },
  evidence = false,
) {
  const clubs = {
    away: new Map<string, ReturnType<typeof fieldingLine>>(),
    home: new Map<string, ReturnType<typeof fieldingLine>>(),
  };
  const clubsOnDefense = new Set<BattingSide>();
  const doublePlays = { away: 0, home: 0 };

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

  function record({ batting, inning, fielders, play, runnerPlay, runnerPlays }: GamePitchEvent) {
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

    const before = evidence ? opportunityCredits(current, play) : undefined;
    recordPlay(current, outs, play, runnerPlay);
    if (outs === 2) doublePlays[side]++;
    if (evidence) recordFieldingEvidence(current, { play, runnerPlay, runnerPlays }, before);
  }

  function lines(side: BattingSide): FieldingLine[] {
    return [...clubs[side].values()].map((line) => ({
      ...line,
      ...(evidence &&
        line.position === 'C' && {
          stolenBasesAllowed: line.stolenBasesAllowed ?? 0,
          catcherCaughtStealing: line.catcherCaughtStealing ?? 0,
        }),
    }));
  }

  function teamDoublePlays(side: BattingSide) {
    return doublePlays[side];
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
    if (incident.kind === 'stealHome' || incident.homeStealRunnerId)
      creditHomeSteal(
        current,
        incident.actions.some(
          (action) =>
            action.type === 'out' &&
            (!incident.homeStealRunnerId || action.runnerId === incident.homeStealRunnerId),
        ),
      );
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
    if (outs === 2) doublePlays[side]++;
  }

  return {
    record,
    recordAutomaticOut,
    recordIncident,
    recordDesignatedHitters,
    lines,
    teamDoublePlays,
  };
}

function creditHomeSteal(current: CurrentFielders, caught: boolean) {
  const catcher = fielderAt(current, 'C');
  if (caught) catcher.catcherCaughtStealing = (catcher.catcherCaughtStealing ?? 0) + 1;
  else catcher.stolenBasesAllowed = (catcher.stolenBasesAllowed ?? 0) + 1;
}

function recordFieldingEvidence(
  current: CurrentFielders,
  { play, runnerPlay, runnerPlays }: Pick<GamePitchEvent, 'play' | 'runnerPlay' | 'runnerPlays'>,
  before: { chances: number; errors: number } | undefined,
) {
  const evidence = fieldingEvidence(play?.contact);
  const opportunity = evidence?.opportunity;
  const position = evidence?.fielder;
  if (opportunity && position && play && before)
    recordOpportunity(current, play, position, opportunity.expectedOuts, before);
  if (play?.uncaughtThirdStrike?.homeStealRunnerId) creditHomeSteal(current, false);
  creditCatcherSteals(current, [...(runnerPlay ? [runnerPlay] : []), ...(runnerPlays ?? [])]);
}

function creditCatcherSteals(current: CurrentFielders, steals: readonly RunnerPlayEvent[]) {
  const catcher = fielderAt(current, 'C');
  for (const steal of steals) {
    if (steal.outcome === 'stolenBase')
      catcher.stolenBasesAllowed = (catcher.stolenBasesAllowed ?? 0) + 1;
    else if (steal.thrown && steal.defense.some(({ fielder }) => fielder === 'C'))
      catcher.catcherCaughtStealing = (catcher.catcherCaughtStealing ?? 0) + 1;
  }
}

function opportunityCredits(current: CurrentFielders, play?: PlateAppearanceEvent) {
  const evidence = fieldingEvidence(play?.contact);
  if (!evidence) return undefined;
  const line = fielderAt(current, evidence.fielder);
  return { chances: line.putouts + line.assists + line.errors, errors: line.errors };
}

function recordOpportunity(
  current: CurrentFielders,
  play: PlateAppearanceEvent,
  position: FieldingPosition,
  expectedOuts: number,
  before: { chances: number; errors: number },
) {
  const line = fielderAt(current, position);
  const total = (line.opportunities ??= {
    version: 1,
    count: 0,
    expectedOuts: 0,
    outs: 0,
    chances: 0,
    errors: 0,
  });
  total.count++;
  total.expectedOuts += expectedOuts;
  total.outs += Number(play.defense.some(({ retires }) => retires === play.batterId));
  total.chances += Math.min(1, line.putouts + line.assists + line.errors - before.chances);
  total.errors += Math.min(1, line.errors - before.errors);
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
    const position =
      play.outcome === 'catcherInterference'
        ? 'C'
        : (play.contact?.obstruction?.fielder ?? play.contact?.fielding?.fielder);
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
  evidence = false,
): (box: GameBoxScore, event?: GameEvent) => GameBoxScore {
  if (!enabled) return (box) => box;
  const fielding = createFieldingScorecard(starters, designatedHitters, evidence);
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
      away: {
        ...box.away,
        ...(evidence && {
          fieldingReference: 1 as const,
          fieldingDoublePlays: fielding.teamDoublePlays('away'),
        }),
        fielding: fielding.lines('away'),
      },
      home: {
        ...box.home,
        ...(evidence && {
          fieldingReference: 1 as const,
          fieldingDoublePlays: fielding.teamDoublePlays('home'),
        }),
        fielding: fielding.lines('home'),
      },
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
