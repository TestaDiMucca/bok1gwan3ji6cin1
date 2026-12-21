import type { LineupPlayer } from '#models/exhibition';
import type { GameResult, PitchingAppearance } from '#models/game-result';
import type { ClubInjury } from '#models/league/league';
import type { FrozenManagerStrategy } from '#models/league/manager-strategy';
import { wasPlayed } from '#server/baseball/league/analysis/postgame';
import { completedPlan } from '#server/baseball/league/managers/strategy/commits';
import { catchingGames, type CatcherGames } from '#server/baseball/league/workload/lineup-workload';
import { canStart, type RotationWorkload } from '#server/baseball/league/workload/rotation-workload';
import { reviewRotation } from '#simulation/decisions/managers/strategy/rotation/review';
import type { LineupWorkload, RecentLineupWorkload } from '#simulation/models/lineup-policy';

export interface ClubGameRecord {
  readonly lineup: readonly LineupPlayer[];
  readonly strategy?: FrozenManagerStrategy;
  readonly result: GameResult;
  readonly side: 'away' | 'home';
}

export interface ClubWorkloadBase {
  readonly strategy?: FrozenManagerStrategy;
  readonly lineupWorkload?: LineupWorkload;
  readonly catcherGames?: CatcherGames;
  readonly rotationWorkload?: RotationWorkload;
  /** Pitch counts for the latest games, newest first. */
  readonly pitchGames?: readonly ReadonlyMap<string, number>[];
  readonly injuredList?: readonly ClubInjury[];
}

export interface ClubWorkload extends Omit<ClubWorkloadBase, 'pitchGames' | 'catcherGames'> {
  readonly recentPitches?: ReadonlyMap<string, number>;
}

const recentPitchGames = 3;

/** Carries a club's frozen manager plan, workload and injuries across completed tournament games. */
export function advanceClubWorkload(
  base: ClubWorkloadBase,
  history: readonly ClubGameRecord[],
  roster: readonly { id: string }[] = [],
): ClubWorkload {
  const played = history.filter(({ result }) => wasPlayed(result));
  const counted = history.filter(({ result }) => result.forfeit?.countsStats !== false);
  const injuredList = injuriesAfter(base.injuredList, history, roster);
  const strategy = played.length ? nextStrategy(base.strategy, played.at(-1)!) : base.strategy;
  return {
    strategy: strategy && {
      ...strategy,
      ...(strategy.injuredPitchers && { injuredPitchers: injuredList?.map(({ id }) => id) ?? [] }),
    },
    injuredList,
    lineupWorkload:
      base.lineupWorkload && lineupAfter(base.lineupWorkload, base.catcherGames, counted),
    rotationWorkload: base.rotationWorkload && rotationAfter(base.rotationWorkload, history),
    recentPitches: base.pitchGames && pitchesAfter(base.pitchGames, history),
  };
}

function nextStrategy(base: FrozenManagerStrategy | undefined, last: ClubGameRecord) {
  const used = last.strategy ?? base;
  if (!used) return undefined;
  const countsStats = last.result.forfeit?.countsStats !== false;
  const injured = [
    ...(used.injuredPitchers ?? []),
    ...(last.result.injuries ?? [])
      .filter(({ side }) => side === last.side)
      .map(({ playerId }) => playerId),
  ];
  const review = reviewRotation(
    used,
    last.result[last.side].pitchingAppearances ?? [],
    injured,
    countsStats,
  );
  return { ...used, plan: completedPlan({ ...used, plan: review.plan }, countsStats) };
}

function appearances({ result, side }: ClubGameRecord): readonly PitchingAppearance[] {
  return result[side].pitchingAppearances ?? [];
}

function injuriesAfter(
  base: readonly ClubInjury[] | undefined,
  history: readonly ClubGameRecord[],
  roster: readonly { id: string }[],
) {
  if (!base && !history.some(({ result }) => result.injuries?.length)) return base;
  const injured = new Map<string, ClubInjury>();
  for (const injury of base ?? [])
    injured.set(injury.id, { ...injury, gamesRemaining: injury.gamesRemaining - history.length });
  history.forEach(({ result, side }, index) => {
    for (const { side: injurySide, playerId, gamesOut } of result.injuries ?? []) {
      const player = roster.find(({ id }) => id === playerId) as ClubInjury | undefined;
      const gamesRemaining = gamesOut - (history.length - 1 - index);
      if (injurySide !== side || !player) continue;
      const { id, firstName, lastName, name, position, secondaryPositions } = player;
      injured.set(playerId, {
        id,
        firstName,
        lastName,
        name,
        position,
        secondaryPositions,
        gamesRemaining,
      });
    }
  });
  return [...injured.values()].filter(({ gamesRemaining }) => gamesRemaining > 0);
}

function rotationAfter(base: RotationWorkload, history: readonly ClubGameRecord[]) {
  let outings = new Map(base.outings);
  for (const record of history) {
    const next = new Map(
      [...outings].map(([id, outing]) => [id, { ...outing, gamesAgo: outing.gamesAgo + 1 }]),
    );
    for (const line of appearances(record)) {
      if (line.pitches <= 0 || !(line.started || line.pitches >= base.policy.longOutingPitches))
        continue;
      const previous = next.get(line.playerId);
      if (
        previous?.started &&
        !line.started &&
        !canStart(line.playerId, { ...base, outings: new Map([[line.playerId, previous]]) })
      )
        continue;
      next.set(line.playerId, { gamesAgo: 1, at: null, started: line.started });
    }
    outings = next;
  }
  return { ...base, nextStart: undefined, outings };
}

function pitchesAfter(
  base: readonly ReadonlyMap<string, number>[],
  history: readonly ClubGameRecord[],
) {
  const tournament = history
    .map((record) => new Map(appearances(record).map((line) => [line.playerId, line.pitches])))
    .reverse();
  const pitches = new Map<string, number>();
  for (const game of [...tournament, ...base].slice(0, recentPitchGames))
    for (const [id, count] of game) pitches.set(id, (pitches.get(id) ?? 0) + count);
  return pitches;
}

function lineupAfter(
  base: LineupWorkload,
  catching: CatcherGames | undefined,
  history: readonly ClubGameRecord[],
) {
  if (!history.length) return base;
  let recent = new Map(base.recent);
  for (const { lineup } of history) {
    const next = new Map<string, RecentLineupWorkload>();
    const positions = new Map(lineup.map(({ id, position }) => [id, position]));
    for (const id of new Set([...recent.keys(), ...positions.keys()])) {
      const previous = recent.get(id);
      const position = positions.get(id);
      next.set(id, {
        consecutiveStarts: position ? (previous?.consecutiveStarts ?? 0) + 1 : 0,
        consecutiveFieldStarts:
          position && position !== 'DH' && position !== 'P'
            ? (previous?.consecutiveFieldStarts ?? 0) + 1
            : 0,
        consecutiveCatcherStarts:
          position === 'C' ? (previous?.consecutiveCatcherStarts ?? 0) + 1 : 0,
      });
    }
    recent = next;
  }
  return {
    ...base,
    recent: withCatcherOuts(base.recent, recent, catching, history),
    scheduledBreak: undefined,
  };
}

// Sum the latest games, as the league does: tournament games first, then frozen history.
function withCatcherOuts(
  base: ReadonlyMap<string, RecentLineupWorkload>,
  recent: ReadonlyMap<string, RecentLineupWorkload>,
  catching: CatcherGames | undefined,
  history: readonly ClubGameRecord[],
) {
  return new Map(
    [...recent].map(([id, workload]) => {
      const earlier =
        catching?.byPlayer.get(id) ?? (catching?.complete && !base.has(id) ? zeros : undefined);
      const games = [
        ...history
          .map(({ result, side }) =>
            (result[side].fielding ?? [])
              .filter((line) => line.playerId === id && line.position === 'C')
              .reduce((total, line) => total + line.outs, 0),
          )
          .reverse(),
        ...(earlier ?? []),
      ].slice(0, catchingGames);
      return [
        id,
        games.length === catchingGames
          ? { ...workload, catcherOuts: games.reduce((a, b) => a + b, 0) }
          : workload,
      ];
    }),
  );
}

const zeros: readonly number[] = Array(catchingGames).fill(0);
