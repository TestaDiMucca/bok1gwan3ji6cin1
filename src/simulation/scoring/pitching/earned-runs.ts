import { isFieldingError } from '#helpers/fielding-errors';
import type {
  BattingSide,
  GamePosition,
  IncidentDetail,
  PlateAppearanceEvent,
  RunnerPlayEvent,
} from '#models/game-result';
import { reconstructIncident, type CleanIncidentResult } from './incidents/incident-earned-runs.ts';
import type {
  PlateAppearanceScoringContext,
  ScoringResolution,
} from '#simulation/scoring/plate-appearance-credits';

type Half = Pick<PlateAppearanceEvent, 'batting' | 'inning'>;
type Bases = GamePosition['bases'];

function openHalf({ batting, inning }: Half, bases: Bases = [null, null, null], outs = 0) {
  return {
    batting,
    inning,
    bases,
    outs,
    trips: new Map<string, number>(),
    nextTrip: 0,
    actualRuns: new Set<number>(),
    cleanRuns: new Set<number>(),
  };
}

type Inning = ReturnType<typeof openHalf>;

export function createEarnedRunTracker() {
  let current: Inning | undefined;

  function inningAt(event: Half): Inning {
    if (current?.batting !== event.batting || current.inning !== event.inning)
      current = openHalf(event);
    return current;
  }

  function beginHalf(half: Half, bases: Bases, outs: number) {
    current = openHalf(half, bases, outs);
  }

  function record(
    play: PlateAppearanceEvent,
    context: PlateAppearanceScoringContext,
    actualRuns = play.scoredPlayerIds,
    cleanRuns?: (before: Bases, resolution: ScoringResolution) => readonly string[],
  ): number {
    const inning = inningAt(play);
    inning.trips.set(play.batterId, ++inning.nextTrip);
    const newlyEarned = matchingRuns(inning, actualRuns, inning.actualRuns, inning.cleanRuns);
    if (inning.outs >= 3) return newlyEarned;

    const clean = errorlessPlay(inning, play, context);
    const scored = cleanRuns ? cleanRuns(inning.bases, clean) : clean.scoredPlayerIds;
    inning.bases = clean.bases;
    inning.outs += clean.outsRecorded;
    return newlyEarned + matchingRuns(inning, scored, inning.cleanRuns, inning.actualRuns);
  }

  function recordRunner(play: RunnerPlayEvent) {
    const inning = inningAt(play);
    const { from, to, runnerId, outcome } = play;
    if (inning.outs >= 3 || inning.bases[from - 1] !== runnerId || inning.bases[to - 1] !== null)
      return false;

    const bases: [string | null, string | null, string | null] = [...inning.bases];
    bases[from - 1] = null;
    if (outcome === 'stolenBase') bases[to - 1] = runnerId;
    else inning.outs++;
    inning.bases = bases;
    return true;
  }

  function recordIncident(
    incident: IncidentDetail,
    actualRuns: readonly string[],
    cleanRuns?: (before: Bases, resolution: CleanIncidentResult) => readonly string[],
  ): number {
    const inning = inningAt(incident);
    const earned = matchingRuns(inning, actualRuns, inning.actualRuns, inning.cleanRuns);
    if (inning.outs >= 3) return earned;
    const before = inning.bases;
    const clean = reconstructIncident(before, inning.outs, incident);
    inning.bases = clean.bases;
    inning.outs += clean.outsRecorded;
    return (
      earned +
      matchingRuns(
        inning,
        cleanRuns ? cleanRuns(before, clean) : clean.scoredPlayerIds,
        inning.cleanRuns,
        inning.actualRuns,
      )
    );
  }

  function recordAutomaticOut(half: Half) {
    const inning = inningAt(half);
    // Keep the reconstructed errorless bases, excluding automatic runners and errors.
    inning.outs++;
  }

  function replaceRunner(side: BattingSide, outgoing: string, incoming: string) {
    if (current?.batting !== side) return;
    const [first, second, third] = current.bases;
    const replace = (id: string | null) => (id === outgoing ? incoming : id);
    current.bases = [replace(first), replace(second), replace(third)];
    const trip = current.trips.get(outgoing);
    if (trip !== undefined) current.trips.set(incoming, trip);
    current.trips.delete(outgoing);
  }

  function removeRunner(runnerId: string) {
    if (!current) return;
    const [first, second, third] = current.bases;
    const remove = (runner: string | null) => (runner === runnerId ? null : runner);
    current.bases = [remove(first), remove(second), remove(third)];
    current.trips.delete(runnerId);
  }

  return {
    beginHalf,
    record,
    recordRunner,
    recordIncident,
    recordAutomaticOut,
    replaceRunner,
    removeRunner,
  };
}

function errorlessPlay(
  inning: Inning,
  play: PlateAppearanceEvent,
  context: PlateAppearanceScoringContext,
): ScoringResolution {
  // The automatic runner is absent from the reconstruction and costs no out.
  const differs =
    inning.outs !== context.outsBefore ||
    inning.bases.some((runner, index) => runner !== context.basesBefore[index]);
  if (differs || isFieldingError(play) || play.uncaughtThirdStrike?.charge === 'passedBall')
    return context.reconstruct(inning.bases, inning.outs);
  return {
    bases: context.basesAfter,
    outsRecorded: play.outsRecorded,
    scoredPlayerIds: play.scoredPlayerIds,
    outcome: play.outcome,
    actions: play.actions,
  };
}

function matchingRuns(
  inning: Inning,
  scorers: readonly string[],
  runs: Set<number>,
  otherRuns: ReadonlySet<number>,
): number {
  let earned = 0;
  for (const runner of scorers) {
    let trip = inning.trips.get(runner);
    if (trip === undefined) {
      trip = ++inning.nextTrip;
      inning.trips.set(runner, trip);
    }
    if (runs.has(trip)) continue;
    if (otherRuns.has(trip)) earned++;
    runs.add(trip);
  }
  return earned;
}
