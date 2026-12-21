import type {
  GameEvent,
  PitchingLine,
  PlateAppearanceEvent,
  TeamBoxScore,
} from '#models/game-result';
import {
  InsufficientPitchingEvidenceError,
  pitcherChangeCount,
  recordPitchingEvent,
  type PitchingState,
} from './pitching-plays.ts';

type PitcherLine = Pick<PitchingLine, 'outs' | 'runs'> & { readonly playerId: string };
export interface PitchingContext {
  readonly starter?: string;
  readonly regulationInnings?: number;
  readonly automaticRunner?: boolean;
}

export function pitchingObservations(
  box: TeamBoxScore | undefined,
  events: readonly GameEvent[],
  context: PitchingContext,
  sourceComplete: boolean,
) {
  const lines = pitcherLines(box, context.starter);
  const identitiesKnown = validIdentities(box, lines, context.starter);
  const unknown = () => ({
    complete: false,
    coverageComplete: identitiesKnown,
    pitchers: new Map(lines.map(({ playerId }) => [playerId, '?'])),
  });
  if (
    !sourceComplete ||
    !identitiesKnown ||
    (lines.length > 1 && events.some((event) => !event.pitcherId)) ||
    !context.starter ||
    !lines.length ||
    typeof context.automaticRunner !== 'boolean' ||
    !Number.isInteger(context.regulationInnings) ||
    context.regulationInnings! < 1
  )
    return unknown();
  const state: PitchingState = {
    pitcher: context.starter,
    inning: 0,
    bases: [null, null, null],
    responsibility: new Map(),
    actions: new Map(lines.map(({ playerId }) => [playerId, ''])),
  };
  try {
    const automaticStart = context.automaticRunner
      ? events.findIndex((event) => event.inning > context.regulationInnings!)
      : -1;
    if (automaticStart >= 0)
      return beforeAutomaticRunner(state, events, automaticStart, lines, box, context.starter);
    for (const [index, event] of events.entries())
      recordPitchingEvent(
        state,
        event,
        context.automaticRunner && event.inning > context.regulationInnings!,
        pitcherChangeCount(event, events[index + 1]),
      );
    if (!matchesBox(state.actions, lines) || !matchesTeamBox(lines, box)) return unknown();
    return { complete: true, coverageComplete: true, pitchers: state.actions };
  } catch (error) {
    if (error instanceof InsufficientPitchingEvidenceError) return unknown();
    throw error;
  }
}

function beforeAutomaticRunner(
  state: PitchingState,
  events: readonly GameEvent[],
  start: number,
  lines: readonly PitcherLine[],
  box: TeamBoxScore | undefined,
  starter: string,
) {
  const before = events.slice(0, start);
  const after = events.slice(start);
  const witnessed = new Set<string>();
  for (const [index, event] of before.entries()) {
    recordPitchingEvent(state, event, false, pitcherChangeCount(event, before[index + 1]));
    witnessed.add(event.pitcherId ?? starter);
  }
  const affected = new Set<string>();
  let inning = after[0].inning;
  for (const event of after) {
    if (!Number.isInteger(event.inning) || event.inning < inning)
      throw new InsufficientPitchingEvidenceError();
    inning = event.inning;
    const pitcher = event.pitcherId ?? (lines.length === 1 ? starter : undefined);
    if (!pitcher || !state.actions.has(pitcher)) throw new InsufficientPitchingEvidenceError();
    affected.add(pitcher);
    if (event.incident && event.incident.pitcherId !== pitcher)
      throw new InsufficientPitchingEvidenceError();
    for (const change of event.substitutions ?? []) {
      if (change.team !== event.batting && change.position === 'P') {
        affected.add(change.incomingId);
        if (change.incomingId !== pitcher) throw new InsufficientPitchingEvidenceError();
      }
    }
  }
  const teamMatches = matchesTeamBox(lines, box);
  const suffixRuns = unambiguousSuffixRuns(after);
  const prefixRuns = [...state.actions.values()].reduce(
    (total, actions) => total + [...actions].filter((action) => action === '-').length,
    0,
  );
  const consistentRuns =
    suffixRuns !== undefined &&
    lines.reduce((total, line) => total + line.runs, 0) === prefixRuns + suffixRuns;
  const pitchers = new Map(
    lines.map((line) => [
      line.playerId,
      teamMatches
        ? !affected.has(line.playerId) &&
          witnessed.has(line.playerId) &&
          matchesBox(state.actions, [line])
          ? state.actions.get(line.playerId)!
          : (runsAfterPrefix(
              line,
              state.actions.get(line.playerId)!,
              consistentRuns && (witnessed.has(line.playerId) || affected.has(line.playerId)),
            ) ??
            orderedOutsBeforeRuns(
              line,
              state.actions.get(line.playerId)!,
              after,
              consistentRuns,
              witnessed.has(line.playerId),
            ) ??
            scorelessFromBox(line, events, starter, state.actions.get(line.playerId)!))
        : '?',
    ]),
  );
  return { complete: ![...pitchers.values()].includes('?'), coverageComplete: true, pitchers };
}

function orderedOutsBeforeRuns(
  line: PitcherLine,
  prefix: string,
  events: readonly GameEvent[],
  consistentRuns: boolean,
  witnessed: boolean,
): string | undefined {
  if (!consistentRuns || !Number.isInteger(line.outs) || !Number.isInteger(line.runs))
    return undefined;
  const initialOuts = [...prefix].filter((action) => action === '+').length;
  const initialRuns = [...prefix].filter((action) => action === '-').length;
  if (line.runs < initialRuns) return undefined;
  const evidence = orderedPitchingOuts(line.playerId, events, witnessed);
  if (!evidence?.active || initialOuts + evidence.outs !== line.outs) return undefined;
  return prefix + '+'.repeat(evidence.outs) + '-'.repeat(line.runs - initialRuns);
}

function orderedPitchingOuts(pitcherId: string, events: readonly GameEvent[], witnessed: boolean) {
  let active = witnessed;
  let seenRun = false;
  let outs = 0;
  for (const event of events) {
    if (event.pitcherId === pitcherId) active = true;
    if (!active) continue;
    const ours = event.pitcherId === pitcherId;
    if (ours && hasRunnerOut(event)) return undefined;
    if (ours && event.type === 'automaticOut') {
      if (seenRun) return undefined;
      outs++;
      continue;
    }
    if (!event.play) continue;
    const actions = orderedTypes(event.play);
    const progress: ReturnType<typeof countPitcherOuts> =
      actions && countPitcherOuts(actions, ours, seenRun, outs);
    if (!progress) return undefined;
    seenRun = progress.seenRun;
    outs = progress.outs;
  }
  return { active, outs };
}

function countPitcherOuts(
  actions: readonly ('out' | 'run')[],
  pitcherActive: boolean,
  seenRun: boolean,
  outs: number,
): { seenRun: boolean; outs: number } | undefined {
  for (const action of actions) {
    if (action === 'run') seenRun = true;
    if (action === 'out' && pitcherActive) {
      if (seenRun) return undefined;
      outs++;
    }
  }
  return { seenRun, outs };
}

function hasRunnerOut(event: GameEvent): boolean {
  return Boolean(
    event.incident?.actions.some((action) => action.type === 'out') ||
    event.runnerPlay?.outcome === 'caughtStealing' ||
    event.runnerPlays?.some((play) => play.outcome === 'caughtStealing'),
  );
}

function orderedTypes(play: PlateAppearanceEvent): ('out' | 'run')[] | undefined {
  if (!Number.isInteger(play.outsRecorded) || play.outsRecorded < 0) return undefined;
  if (!play.actions) {
    if (play.outsRecorded && play.scoredPlayerIds.length) return undefined;
    return [
      ...Array.from({ length: play.outsRecorded }, () => 'out' as const),
      ...play.scoredPlayerIds.map(() => 'run' as const),
    ];
  }
  const runs = play.actions
    .filter((action) => action.type === 'run')
    .map((action) => action.playerId);
  if (
    play.actions.filter((action) => action.type === 'out').length !== play.outsRecorded ||
    JSON.stringify(runs) !== JSON.stringify(play.scoredPlayerIds)
  )
    return undefined;
  return play.actions.map((action) => action.type);
}

function unambiguousSuffixRuns(events: readonly GameEvent[]): number | undefined {
  let runs = 0;
  for (const event of events) {
    if (event.incident?.actions.some((action) => action.type === 'advance' && action.to === 4))
      return undefined;
    if (!event.play) continue;
    const scored = event.play.runners
      .filter((runner) => runner.result === 'run')
      .map((runner) => runner.playerId);
    if (
      JSON.stringify([...scored].sort()) !== JSON.stringify([...event.play.scoredPlayerIds].sort())
    )
      return undefined;
    runs += scored.length;
  }
  return runs;
}

function runsAfterPrefix(
  line: PitcherLine,
  prefix: string,
  witnessed: boolean,
): string | undefined {
  const outs = [...prefix].filter((action) => action === '+').length;
  const runs = [...prefix].filter((action) => action === '-').length;
  if (
    !witnessed ||
    !Number.isInteger(line.outs) ||
    !Number.isInteger(line.runs) ||
    line.outs !== outs ||
    line.runs < runs
  )
    return undefined;
  return prefix + '-'.repeat(line.runs - runs);
}

function scorelessFromBox(
  line: PitcherLine,
  events: readonly GameEvent[],
  starter: string,
  prefix: string,
): string {
  if (
    line.runs !== 0 ||
    prefix.includes('-') ||
    !Number.isInteger(line.outs) ||
    line.outs < prefix.length
  )
    return '?';
  const appearances = events.filter((event) => (event.pitcherId ?? starter) === line.playerId);
  if (!appearances.length) return '?';
  let outs = 0;
  for (const event of appearances) {
    if (hasRunnerOut(event)) return '?';
    if (event.type === 'automaticOut') {
      outs++;
      continue;
    }
    const play = event.play;
    if (!play) continue;
    if (
      !Number.isInteger(play.outsRecorded) ||
      play.outsRecorded < 0 ||
      (play.actions &&
        play.actions.filter((action) => action.type === 'out').length !== play.outsRecorded) ||
      play.scoredPlayerIds.includes(play.batterId)
    )
      return '?';
    outs += play.outsRecorded;
  }
  return outs === line.outs ? '+'.repeat(outs) : '?';
}

function validIdentities(
  box: TeamBoxScore | undefined,
  lines: readonly PitcherLine[],
  starter: string | undefined,
) {
  return (
    lines.length > 0 &&
    (!box?.pitchingAppearances?.length || box.pitchingAppearances.length === lines.length) &&
    new Set(lines.map(({ playerId }) => playerId)).size === lines.length &&
    Boolean(starter && lines.some(({ playerId }) => playerId === starter))
  );
}

function matchesTeamBox(lines: readonly PitcherLine[], box: TeamBoxScore | undefined) {
  if (!box?.pitching) return false;
  return (
    lines.reduce((sum, line) => sum + line.outs, 0) === box.pitching.outs &&
    lines.reduce((sum, line) => sum + line.runs, 0) === box.pitching.runs
  );
}

function pitcherLines(box: TeamBoxScore | undefined, starter?: string): PitcherLine[] {
  if (!box) return [];
  if (Array.isArray(box.pitchingAppearances) && box.pitchingAppearances.length)
    return box.pitchingAppearances.filter((line) => typeof line.playerId === 'string');
  return starter && box.pitching ? [{ playerId: starter, ...box.pitching }] : [];
}

function matchesBox(actions: ReadonlyMap<string, string>, lines: readonly PitcherLine[]): boolean {
  return lines.every((line) => {
    const recorded = actions.get(line.playerId);
    return (
      recorded !== undefined &&
      Number.isInteger(line.outs) &&
      Number.isInteger(line.runs) &&
      [...recorded].filter((action) => action === '+').length === line.outs &&
      [...recorded].filter((action) => action === '-').length === line.runs
    );
  });
}
