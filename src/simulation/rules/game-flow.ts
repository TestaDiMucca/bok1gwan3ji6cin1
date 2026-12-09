import type { ExhibitionFixture } from '#models/exhibition';
import type { BattingSide, PlayOutcome, RunnerPlayEvent } from '#models/game-result';
import { orderedPlay } from './advanced-plays.ts';
import { isHit, resolvePlay, type Bases, type ResolvedPlay } from './play-resolution.ts';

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
  const lineupSize = fixture[batting].lineup.length;
  const next: GameState = {
    ...state,
    bases: credited.bases,
    outs: state.outs + credited.outsRecorded,
    runs: { ...state.runs, [batting]: state.runs[batting] + credited.scoredPlayerIds.length },
    nextBatter: { ...state.nextBatter, [batting]: (state.nextBatter[batting] + 1) % lineupSize },
  };

  if (lateInning && gameIsOver(next)) {
    const bases = next.outs >= 3 ? openingState.bases : next.bases;
    return { state: { ...next, bases, final: true }, credited };
  }
  if (next.outs < 3) return { state: next, credited };
  return { state: beginNextHalf(next, fixture), credited };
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
  if (next.inning >= fixture.rules.regulationInnings && gameIsOver(next)) {
    return { state: { ...next, bases: openingState.bases, final: true }, stranded: bases };
  }
  return { state: beginNextHalf(next, fixture), stranded: bases };
}

function gameIsOver(state: GameState): boolean {
  const { away, home } = state.runs;
  if (state.batting === 'away') return state.outs === 3 && home > away;
  return home > away || (state.outs === 3 && away > home);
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
  const batterId = fixture.home.lineup[state.nextBatter.home].id;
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
  return { ...play, ...orderedPlay(outcome, bases, actions.slice(0, winningAction + 1), outs) };
}

function beginNextHalf(state: GameState, fixture: ExhibitionFixture): GameState {
  const inning = state.inning + (state.batting === 'home' ? 1 : 0);
  const batting = state.batting === 'away' ? 'home' : 'away';
  const lineup = fixture[batting].lineup;
  const previousBatter = (state.nextBatter[batting] + lineup.length - 1) % lineup.length;
  const automaticRunner =
    fixture.rules.automaticRunner && inning > fixture.rules.regulationInnings
      ? lineup[previousBatter].id
      : null;

  return { ...state, batting, inning, outs: 0, bases: [null, automaticRunner, null] };
}
