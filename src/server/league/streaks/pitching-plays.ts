import type {
  BattingSide,
  Count,
  GameEvent,
  IncidentDetail,
  PlateAppearanceEvent,
  RunnerPlayEvent,
} from '#models/game-result';
import {
  pitcherResponsibilityAfterPlay,
  replaceResponsibleRunner,
  retireResponsibleRunner,
  type RunnerResponsibility,
} from '#simulation/scoring/pitching/pitcher-responsibility';
import { inheritedWalkOwner } from '#simulation/scoring/pitching/inherited-count';

type Bases = [string | null, string | null, string | null];
type Action = { type: 'out' | 'run'; playerId: string };
export interface PitchingState {
  pitcher: string;
  inning: number;
  inheritedWalk?: string;
  bases: Bases;
  responsibility: RunnerResponsibility;
  actions: Map<string, string>;
}

export class InsufficientPitchingEvidenceError extends Error {
  constructor() {
    super('Insufficient ordered pitching evidence.');
    this.name = 'InsufficientPitchingEvidenceError';
  }
}

function unknown(): never {
  throw new InsufficientPitchingEvidenceError();
}

function append(state: PitchingState, pitcher: string | undefined, action: '+' | '-') {
  if (!pitcher || !state.actions.has(pitcher)) unknown();
  state.actions.set(pitcher, state.actions.get(pitcher)! + action);
}

export function pitcherChangeCount(event: GameEvent, next?: GameEvent): Count | undefined {
  if (event.pitch) return event.pitch.countBefore;
  if (event.type === 'automaticOut') return { balls: 0, strikes: 0 };
  if (
    event.type === 'prePitch' &&
    ['pickoff', 'pickoffError', 'balk'].includes(event.incident.kind) &&
    next?.sequence === event.sequence + 1 &&
    next.inning === event.inning &&
    next.batting === event.batting &&
    next.batterId === event.batterId &&
    next.pitcherId === event.pitcherId
  )
    return next.pitch?.countBefore;
  return undefined;
}

export function recordPitchingEvent(
  state: PitchingState,
  event: GameEvent,
  automatic: boolean,
  changeCount = event.pitch?.countBefore,
) {
  if (!Number.isInteger(event.inning) || event.inning < 1) unknown();
  startInning(state, event.inning, automatic);
  applyPitcherChange(state, event.pitcherId, changeCount);
  validatePitcherEvent(state, event);
  recordEventActions(state, event);
  if (event.type === 'automaticOut') append(state, event.pitcherId, '+');
}

function startInning(state: PitchingState, inning: number, automatic: boolean) {
  if (state.inning === inning) return;
  if (automatic) unknown();
  state.inning = inning;
  state.bases = [null, null, null];
  state.responsibility = new Map();
  state.inheritedWalk = undefined;
}

function applyPitcherChange(state: PitchingState, pitcherId: string | undefined, count?: Count) {
  if (!pitcherId || pitcherId === state.pitcher) return;
  if (!count) unknown();
  state.inheritedWalk = inheritedWalkOwner(state.inheritedWalk, state.pitcher, count);
  state.pitcher = pitcherId;
}

function validatePitcherEvent(state: PitchingState, event: GameEvent) {
  if (!state.actions.has(state.pitcher)) unknown();
  if (event.incident && event.incident.pitcherId !== state.pitcher) unknown();
}

function recordEventActions(state: PitchingState, event: GameEvent) {
  applySubstitutions(state, event.batting, event);
  applyRunnerRemovals(state, event);
  validateCombinedEvent(event);
  if (event.play) recordAppearance(state, event.play, event.incident);
  if (event.incident && event.incident.kind !== 'uncaughtThirdStrike')
    recordIncident(state, event.incident);
  for (const runner of [event.runnerPlay, ...(event.runnerPlays ?? [])]) {
    if (runner && !representedByIncident(runner, event.incident)) recordRunner(state, runner);
  }
}

function applyRunnerRemovals(state: PitchingState, event: GameEvent) {
  for (const { team, runnerId } of event.runnerRemovals ?? []) {
    const base = state.bases.indexOf(runnerId);
    if (team !== event.batting || base < 0) unknown();
    state.bases[base] = null;
    state.responsibility = retireResponsibleRunner(state.responsibility, runnerId);
  }
}

function validateCombinedEvent(event: GameEvent) {
  if (event.incident?.kind === 'uncaughtThirdStrike' && !event.play) unknown();
  if (
    event.play &&
    event.incident &&
    event.play.outcome !== 'walk' &&
    event.incident.kind !== 'uncaughtThirdStrike'
  )
    unknown();
  if (event.play && event.runnerPlay && event.play.outcome !== 'walk') unknown();
}

function applySubstitutions(state: PitchingState, batting: BattingSide, event: GameEvent) {
  for (const change of event.substitutions ?? []) {
    if (change.team !== batting && change.position === 'P' && change.incomingId !== state.pitcher)
      unknown();
    if (change.team !== batting || change.position !== 'PR') continue;
    const index = state.bases.indexOf(change.outgoingId);
    if (index < 0 || !state.responsibility.get(change.outgoingId)) unknown();
    state.bases[index] = change.incomingId;
    state.responsibility = replaceResponsibleRunner(
      state.responsibility,
      change.outgoingId,
      change.incomingId,
    );
  }
}

function nextBases(before: Bases, play: PlateAppearanceEvent): Bases {
  const after: Bases = [...before];
  for (const move of play.runners) {
    if (
      ![0, 1, 2, 3].includes(move.from) ||
      ![1, 2, 3, 4].includes(move.to) ||
      !['safe', 'out', 'run'].includes(move.result) ||
      (move.result === 'run' && move.to !== 4) ||
      (move.result === 'safe' && move.to === 4)
    )
      unknown();
    if (move.from === 0) continue;
    if (after[move.from - 1] !== move.playerId) unknown();
    after[move.from - 1] = null;
  }
  for (const move of play.runners) {
    if (move.result === 'safe' && move.to < 4) {
      if (after[move.to - 1]) unknown();
      after[move.to - 1] = move.playerId;
    }
  }
  const scored = play.runners.filter((move) => move.result === 'run').map((move) => move.playerId);
  if (JSON.stringify([...scored].sort()) !== JSON.stringify([...play.scoredPlayerIds].sort()))
    unknown();
  return after;
}

function recordAppearance(
  state: PitchingState,
  play: PlateAppearanceEvent,
  incident?: IncidentDetail,
) {
  const before = state.bases;
  const after = nextBases(before, play);
  const owner = play.outcome === 'walk' ? (state.inheritedWalk ?? state.pitcher) : state.pitcher;
  state.inheritedWalk = undefined;
  if (
    play.outcome === 'fieldersChoice' &&
    !play.actions &&
    [...state.responsibility.values()].some((pitcher) => pitcher !== owner)
  )
    unknown();
  for (const runner of [...before, ...after, ...play.scoredPlayerIds]) {
    if (runner && runner !== play.batterId && !state.responsibility.get(runner)) unknown();
  }
  const result = pitcherResponsibilityAfterPlay(state.responsibility, {
    pitcherId: owner,
    batterId: play.batterId,
    outcome: play.outcome,
    actions: play.actions,
    basesBefore: before,
    basesAfter: after,
    scoredPlayerIds: play.scoredPlayerIds,
  });
  const actions = orderedAppearanceActions(play, incident);
  for (const action of actions) {
    if (action.type === 'out') append(state, owner, '+');
    else append(state, result.scored.get(action.playerId), '-');
  }
  state.bases = after;
  state.responsibility = result.onBase;
}

function orderedAppearanceActions(play: PlateAppearanceEvent, incident?: IncidentDetail): Action[] {
  let actions: readonly Action[] | undefined = play.actions;
  if (!actions && incident?.kind === 'uncaughtThirdStrike') {
    actions = incident.actions.flatMap<Action>((action) =>
      action.type === 'out'
        ? [{ type: 'out' as const, playerId: action.runnerId }]
        : action.to === 4
          ? [{ type: 'run' as const, playerId: action.runnerId }]
          : [],
    );
  }
  if (!actions) {
    if (play.outsRecorded && play.scoredPlayerIds.length) unknown();
    return [
      ...Array.from({ length: play.outsRecorded }, () => ({
        type: 'out' as const,
        playerId: play.batterId,
      })),
      ...play.scoredPlayerIds.map((playerId) => ({ type: 'run' as const, playerId })),
    ];
  }
  const runs = actions.filter((action) => action.type === 'run').map((action) => action.playerId);
  if (
    actions.filter((action) => action.type === 'out').length !== play.outsRecorded ||
    JSON.stringify(runs) !== JSON.stringify(play.scoredPlayerIds)
  )
    unknown();
  return [...actions];
}

function recordIncident(state: PitchingState, incident: IncidentDetail) {
  for (const action of incident.actions) {
    if (!action.from || state.bases[action.from - 1] !== action.runnerId) unknown();
    state.bases[action.from - 1] = null;
    if (action.type === 'out') {
      append(state, state.pitcher, '+');
      state.responsibility = retireResponsibleRunner(state.responsibility, action.runnerId);
    } else if (action.type !== 'advance') {
      unknown();
    } else if (action.to === 4) {
      append(state, state.responsibility.get(action.runnerId), '-');
      state.responsibility = retireResponsibleRunner(state.responsibility, action.runnerId);
    } else {
      if (state.bases[action.to - 1]) unknown();
      state.bases[action.to - 1] = action.runnerId;
    }
  }
}

function representedByIncident(play: RunnerPlayEvent, incident?: IncidentDetail): boolean {
  return Boolean(
    incident?.actions.some(
      (action) =>
        action.runnerId === play.runnerId &&
        action.from === play.from &&
        (action.type === 'out' ? play.outcome === 'caughtStealing' : action.to >= play.to),
    ),
  );
}

function recordRunner(state: PitchingState, play: RunnerPlayEvent) {
  if (state.bases[play.from - 1] !== play.runnerId) unknown();
  state.bases[play.from - 1] = null;
  if (play.outcome === 'caughtStealing') {
    append(state, state.pitcher, '+');
    state.responsibility = retireResponsibleRunner(state.responsibility, play.runnerId);
  } else if (play.outcome === 'stolenBase') {
    if (state.bases[play.to - 1]) unknown();
    state.bases[play.to - 1] = play.runnerId;
  } else unknown();
}
