import type { GamePosition, PlateAppearanceEvent, RunnerPlayEvent } from '#models/game-result';
import type { PlateAppearanceScoringContext } from './plate-appearance-credits.ts';

type Half = Pick<PlateAppearanceEvent, 'batting' | 'inning'>;
type Bases = GamePosition['bases'];

function openHalf({ batting, inning }: Half) {
  return {
    batting, inning,
    bases: [null, null, null] as Bases,
    outs: 0,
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
    if (current?.batting !== event.batting || current.inning !== event.inning) current = openHalf(event);
    return current;
  }

  function record(play: PlateAppearanceEvent, context: PlateAppearanceScoringContext): number {
    const inning = inningAt(play);
    inning.trips.set(play.batterId, ++inning.nextTrip);
    const newlyEarned = matchingRuns(inning, play.scoredPlayerIds, inning.actualRuns, inning.cleanRuns);
    if (inning.outs >= 3) return newlyEarned;

    const clean = errorlessPlay(inning, play, context);
    inning.bases = clean.bases;
    inning.outs += clean.outsRecorded;
    return newlyEarned + matchingRuns(inning, clean.scoredPlayerIds, inning.cleanRuns, inning.actualRuns);
  }

  function recordRunner(play: RunnerPlayEvent) {
    const inning = inningAt(play);
    const { from, to, runnerId, outcome } = play;
    if (inning.outs >= 3 || inning.bases[from - 1] !== runnerId || inning.bases[to - 1] !== null) return;

    const bases: [string | null, string | null, string | null] = [...inning.bases];
    bases[from - 1] = null;
    if (outcome === 'stolenBase') bases[to - 1] = runnerId;
    else inning.outs++;
    inning.bases = bases;
  }

  return { record, recordRunner };
}

function errorlessPlay(inning: Inning, play: PlateAppearanceEvent, context: PlateAppearanceScoringContext) {
  // The automatic runner is absent from the reconstruction and costs no out.
  const differs = inning.outs !== context.outsBefore || inning.bases.some((runner, index) => runner !== context.basesBefore[index]);
  if (differs || play.outcome === 'reachedOnError') return context.reconstruct(inning.bases, inning.outs);
  return { bases: context.basesAfter, outsRecorded: play.outsRecorded, scoredPlayerIds: play.scoredPlayerIds };
}

function matchingRuns(inning: Inning, scorers: readonly string[], runs: Set<number>, otherRuns: ReadonlySet<number>): number {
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
