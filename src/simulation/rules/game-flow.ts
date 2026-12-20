import type { ExhibitionFixture } from '#models/exhibition';
import type {
  BattingSide,
  IncidentDetail,
  PlayOutcome,
  RunnerPlayEvent,
} from '#models/game-result';
import { orderedPlay } from './advanced-plays.ts';
import { isHit, resolvePlay, type Bases, type ResolvedPlay } from './play-resolution.ts';
import { battingOrder, batterAt } from './assignments.ts';

export interface GameState {
  readonly inning: number;
  readonly batting: BattingSide;
  readonly outs: number;
  readonly bases: Bases;
  readonly runs: Readonly<Record<BattingSide, number>>;
  readonly nextBatter: Readonly<Record<BattingSide, number>>;
  readonly final: boolean;
}

export const openingState: GameState = {
  inning: 1,
  batting: 'away',
  outs: 0,
  bases: [null, null, null],
  runs: { away: 0, home: 0 },
  nextBatter: { away: 0, home: 0 },
  final: false,
};

export function applyPlay(state: GameState, play: ResolvedPlay, fixture: ExhibitionFixture) {
  const { batting, inning } = state;
  const lateInning = inning >= fixture.rules.regulationInnings;
  const credited = lateInning && batting === 'home' ? creditWalkOff(state, play, fixture) : play;
  const lineupSize = battingOrder(fixture[batting]).length;
  const next: GameState = {
    ...state,
    bases: credited.bases,
    outs: state.outs + credited.outsRecorded,
    runs: { ...state.runs, [batting]: state.runs[batting] + credited.scoredPlayerIds.length },
    nextBatter: { ...state.nextBatter, [batting]: (state.nextBatter[batting] + 1) % lineupSize },
  };

  return { ...afterOuts(next, fixture), credited };
}

/** Advance a vacant batting slot without creating a plate appearance. */
export function applyAutomaticOut(state: GameState, fixture: ExhibitionFixture) {
  const lineupSize = battingOrder(fixture[state.batting]).length;
  if (lineupSize === 0) throw new Error('A batting order must contain at least one slot.');
  const next: GameState = {
    ...state,
    outs: state.outs + 1,
    nextBatter: {
      ...state.nextBatter,
      [state.batting]: (state.nextBatter[state.batting] + 1) % lineupSize,
    },
  };
  return afterOuts(next, fixture);
}

function afterOuts(next: GameState, fixture: ExhibitionFixture) {
  const { inning } = next;
  const lateInning = inning >= fixture.rules.regulationInnings;
  if ((lateInning && gameIsOver(next)) || completedHalfEndsGame(next, fixture)) {
    const bases = next.outs >= 3 ? openingState.bases : next.bases;
    return { state: { ...next, bases, final: true } };
  }
  if (next.outs < 3) return { state: next };
  return { state: beginNextHalf(next, fixture) };
}

export function applyRunnerPlay(
  state: GameState,
  play: RunnerPlayEvent,
  fixture: ExhibitionFixture,
) {
  const bases: [string | null, string | null, string | null] = [...state.bases];
  bases[play.from - 1] = null;
  const caught = play.outcome === 'caughtStealing';
  if (!caught) bases[play.to - 1] = play.runnerId;
  const next = { ...state, bases, outs: state.outs + Number(caught) };
  if (next.outs < 3) return { state: next, stranded: bases };
  if (
    (next.inning >= fixture.rules.regulationInnings && gameIsOver(next)) ||
    completedHalfEndsGame(next, fixture)
  ) {
    return { state: { ...next, bases: openingState.bases, final: true }, stranded: bases };
  }
  return { state: beginNextHalf(next, fixture), stranded: bases };
}

/** Apply ordered runner-only actions without consuming the active plate appearance. */
export function applyPrePitchIncident(
  state: GameState,
  incident: IncidentDetail,
  fixture: ExhibitionFixture,
) {
  if (incident.inning !== state.inning || incident.batting !== state.batting || state.final)
    throw new Error('Incident must occur in the current half inning.');
  const bases: [string | null, string | null, string | null] = [...state.bases];
  const actions: IncidentDetail['actions'][number][] = [];
  const scoredPlayerIds: string[] = [];
  let outs = state.outs;
  for (const action of incident.actions) {
    outs += applyIncidentAction(bases, action, scoredPlayerIds);
    actions.push(action);
    if (outs >= 3 || incidentWalkOff(state, fixture, scoredPlayerIds.length)) break;
  }
  const next: GameState = {
    ...state,
    bases,
    outs,
    runs: { ...state.runs, [state.batting]: state.runs[state.batting] + scoredPlayerIds.length },
  };
  const retired = new Set(
    actions.filter((action) => action.type === 'out').map((action) => action.runnerId),
  );
  const defense = incident.defense.filter((touch) => !touch.retires || retired.has(touch.retires));
  const credited =
    incident.errorAfterActions !== undefined && actions.length <= incident.errorAfterActions
      ? { ...incident, actions, defense, throwingError: false }
      : { ...incident, actions, defense };
  if (
    (next.inning >= fixture.rules.regulationInnings && gameIsOver(next)) ||
    completedHalfEndsGame(next, fixture)
  )
    return {
      state: { ...next, bases: outs >= 3 ? openingState.bases : next.bases, final: true },
      credited,
      stranded: bases,
      scoredPlayerIds,
    };
  if (outs >= 3)
    return { state: beginNextHalf(next, fixture), credited, stranded: bases, scoredPlayerIds };
  return { state: next, credited, stranded: bases, scoredPlayerIds };
}

function applyIncidentAction(
  bases: [string | null, string | null, string | null],
  action: IncidentDetail['actions'][number],
  scored: string[],
) {
  if (!action.from || bases[action.from - 1] !== action.runnerId)
    throw new Error('Incident runner must occupy the recorded base.');
  bases[action.from - 1] = null;
  if (action.type === 'out') return 1;
  if (action.to === 4) scored.push(action.runnerId);
  else {
    if (action.to <= action.from || bases[action.to - 1])
      throw new Error('Invalid runner advance.');
    bases[action.to - 1] = action.runnerId;
  }
  return 0;
}

function incidentWalkOff(state: GameState, fixture: ExhibitionFixture, scored: number) {
  return (
    state.batting === 'home' &&
    state.inning >= fixture.rules.regulationInnings &&
    state.runs.home + scored > state.runs.away
  );
}

function gameIsOver(state: GameState): boolean {
  const { away, home } = state.runs;
  if (state.batting === 'away') return state.outs >= 3 && home > away;
  return home > away || (state.outs >= 3 && away > home);
}

function completedHalfEndsGame(state: GameState, fixture: ExhibitionFixture) {
  if (state.outs < 3) return false;
  const rule = fixture.rules.mercyRule;
  if (
    !rule ||
    state.inning < rule.afterInning ||
    (fixture.competitionPhase === 'postseason' && !rule.postseason)
  )
    return false;
  const lead = state.runs.home - state.runs.away;
  return state.batting === 'away' ? lead >= rule.runsAhead : Math.abs(lead) >= rule.runsAhead;
}

function creditWalkOff(
  state: GameState,
  play: ResolvedPlay,
  fixture: ExhibitionFixture,
): ResolvedPlay {
  if (play.outcome === 'homeRun') return play;

  const runsNeeded = state.runs.away - state.runs.home + 1;
  if (play.scoredPlayerIds.length < runsNeeded) return play;

  const scoredPlayerIds = play.scoredPlayerIds.slice(0, runsNeeded);
  const winner = scoredPlayerIds[runsNeeded - 1];
  const winningRunnerBase = state.bases.indexOf(winner);
  const outcome = walkOffOutcome(play.outcome, winningRunnerBase);
  const batterId = batterAt(fixture.home, state.nextBatter.home)?.id;
  if (!batterId) return play;
  if (play.actions) return creditTimedWalkOff(play, outcome, winner, batterId, state.outs);
  const bases =
    outcome === play.outcome
      ? play.bases
      : resolvePlay(outcome, { batterId, bases: state.bases }).bases;
  return { ...play, outcome, bases, scoredPlayerIds };
}

function walkOffOutcome(outcome: PlayOutcome, winningRunnerBase: number): PlayOutcome {
  if (winningRunnerBase === 2 && (outcome === 'double' || outcome === 'triple')) return 'single';
  if (winningRunnerBase === 1 && outcome === 'triple') return 'double';
  return outcome;
}

function creditTimedWalkOff(
  play: ResolvedPlay,
  outcome: PlayOutcome,
  winner: string,
  batterId: string,
  outs: number,
): ResolvedPlay {
  const actions = play.actions ?? [];
  const winningAction = actions.findIndex(
    ({ type, playerId }) => type === 'run' && playerId === winner,
  );
  const bases: [string | null, string | null, string | null] = [...play.bases];
  if (outcome !== play.outcome && isHit(outcome)) {
    const original = bases.indexOf(batterId);
    if (original >= 0) bases[original] = null;
    bases[outcome === 'single' ? 0 : 1] = batterId;
  }
  const credited = orderedPlay(outcome, bases, actions.slice(0, winningAction + 1), outs);
  return {
    ...play,
    ...credited,
    retirements:
      play.liveBallRulings && !play.retirements?.some(({ playerId }) => playerId === batterId)
        ? credited.retirements?.filter(({ playerId }) => playerId !== batterId)
        : credited.retirements,
  };
}

function beginNextHalf(state: GameState, fixture: ExhibitionFixture): GameState {
  const inning = state.inning + (state.batting === 'home' ? 1 : 0);
  const batting = state.batting === 'away' ? 'home' : 'away';
  const lineup = battingOrder(fixture[batting]);
  const previousBatter = (state.nextBatter[batting] + lineup.length - 1) % lineup.length;
  const automaticRunner =
    fixture.rules.automaticRunner && inning > fixture.rules.regulationInnings
      ? previousAvailableBatter(lineup, previousBatter)
      : null;

  return { ...state, batting, inning, outs: 0, bases: [null, automaticRunner, null] };
}

function previousAvailableBatter(lineup: ReturnType<typeof battingOrder>, slot: number) {
  for (let offset = 0; offset < lineup.length; offset++) {
    const player = lineup[(slot - offset + lineup.length) % lineup.length];
    if (player) return player.id;
  }
  return null;
}
