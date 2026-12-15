import type { ExhibitionFixture } from '#models/exhibition';
import { minimumNoHitterOuts } from '#models/league/playing-rules';
import type {
  BattingSide,
  GameEvent,
  GamePitchEvent,
  GamePosition,
  GameResult,
  Hit,
  NotableGameTracking,
  NotablePlay,
  TeamBoxScore,
} from '#models/game-result';

const sides = ['away', 'home'] as const;
const hitTypes = new Set<string>(['single', 'double', 'triple', 'homeRun']);
const ordinaryOuts = new Set<string>([
  'strikeout',
  'groundout',
  'flyout',
  'lineout',
  'popout',
  'foulOut',
  'infieldFly',
]);
const positions = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'] as const;
const opposite = (side: BattingSide): BattingSide => (side === 'away' ? 'home' : 'away');

export function createNotablePlayTracker(fixture: ExhibitionFixture) {
  const plays: NotablePlay[] = [];
  const hits = new Map<string, Set<Hit>>();
  const imperfect = { away: false, home: false };
  const seen = { away: false, home: false };
  let fieldersComplete = true;
  let lastSequence = 0;

  function record(event: GamePitchEvent, before: GamePosition): void;
  function record(event: GameEvent, before: GamePosition): void;
  function record(event: GameEvent, before: GamePosition) {
    lastSequence = event.sequence;
    seen[event.batting] = true;
    if (!completeFielding(event)) fieldersComplete = false;
    if (runnerReached(event, before)) imperfect[event.batting] = true;
    if (!event.play) return;
    recordCycle(event);
    const defense = defensivePlay(fixture, event);
    if (defense) plays.push(defense);
  }

  function recordCycle(event: GameEvent) {
    if (!event.play) return;
    const play = event.play;
    if (hitTypes.has(play.outcome)) {
      const playerHits = hits.get(play.batterId) ?? new Set<Hit>();
      const wasCycle = playerHits.size === 4;
      playerHits.add(play.outcome as Hit);
      hits.set(play.batterId, playerHits);
      if (!wasCycle && playerHits.size === 4)
        plays.push({
          kind: 'cycle',
          side: event.batting,
          teamId: fixture[event.batting].id,
          sequence: event.sequence,
          inning: event.inning,
          playerId: play.batterId,
        });
    }
  }

  function finish(result: GameResult, position: GamePosition): NotableGameTracking {
    if (result.forfeit) return { status: 'forfeit', fieldersComplete, plays: [] };
    const milestones = sides.flatMap((side) =>
      wholeGamePlays(
        fixture,
        result,
        side,
        position.inning,
        lastSequence,
        seen[opposite(side)] && !imperfect[opposite(side)],
      ),
    );
    return { status: 'complete', fieldersComplete, plays: [...plays, ...milestones] };
  }
  return { record, finish };
}

function completeFielding(event: GameEvent) {
  if (!event.fielders || positions.some((position) => !event.fielders?.[position])) return false;
  if (
    event.play &&
    (event.play.outsRecorded === 2 || event.play.outsRecorded === 3) &&
    !event.play.defense.length
  )
    return false;
  return true;
}

function runnerReached(event: GameEvent, before: GamePosition) {
  if (before.batting === event.batting && before.bases.some(Boolean)) return true;
  if (event.runnerPlay) return true;
  return Boolean(
    event.play &&
    (!ordinaryOuts.has(event.play.outcome) ||
      event.play.runners.some(({ from, result }) => from === 0 && result === 'safe')),
  );
}

function defensivePlay(fixture: ExhibitionFixture, event: GameEvent): NotablePlay | undefined {
  const play = event.play;
  if (!play || (play.outsRecorded !== 2 && play.outsRecorded !== 3)) return undefined;
  const side = opposite(event.batting);
  const position = play.defense[0]?.fielder;
  const playerId = position ? event.fielders?.[position] : undefined;
  return {
    kind: play.outsRecorded === 2 ? 'doublePlay' : 'triplePlay',
    side,
    teamId: fixture[side].id,
    sequence: event.sequence,
    inning: event.inning,
    ...(playerId && { playerId }),
  };
}

function pitcherCredit(score: TeamBoxScore) {
  const appearances = score.pitchingAppearances;
  if (!appearances?.length) return {};
  const pitcherIds = appearances.map(({ playerId }) => playerId);
  const sole =
    appearances.length === 1 &&
    appearances[0].started &&
    appearances[0].outs === score.pitching.outs;
  return { pitcherIds, ...(sole && { playerId: appearances[0].playerId }) };
}

function wholeGamePlays(
  fixture: ExhibitionFixture,
  result: GameResult,
  side: BattingSide,
  inning: number,
  sequence: number,
  perfect: boolean,
) {
  const team = result[side];
  const opponent = result[opposite(side)];
  const record = (kind: NotablePlay['kind']): NotablePlay => ({
    kind,
    side,
    teamId: fixture[side].id,
    sequence,
    inning,
    ...pitcherCredit(team),
  });
  const plays: NotablePlay[] = [];
  if (opponent.runs === 0 && team.runs > 0) plays.push(record('shutout'));
  if (
    opponent.hits === 0 &&
    team.pitching.outs >= minimumNoHitterOuts(fixture.rules.regulationInnings)
  ) {
    plays.push(record('noHitter'));
    if (perfect && team.runs > opponent.runs) plays.push(record('perfectGame'));
  }
  return plays;
}
