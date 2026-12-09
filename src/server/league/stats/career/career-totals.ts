import type {
  BattingLine,
  FieldingLine,
  PitcherBoxDetails,
  TeamBoxScore,
} from '#models/game-result';
import type {
  CareerBatting,
  CareerPitching,
  CareerTotals,
  PitcherRecord,
  SeasonFielding,
} from '#models/league/league-stats';
import type { FieldingPosition } from '#models/exhibition';

type FieldingCounts = Omit<SeasonFielding, 'position'>;
type BattingDetails = NonNullable<TeamBoxScore['details']>['batting'][string];

export interface CareerGameCredits {
  batting: CareerBatting | null;
  pitching: CareerPitching | null;
  fielding?: readonly FieldingLine[];
  pitchingRecord?: PitcherRecord;
}

export function gameCredits(
  box: TeamBoxScore,
  playerId: string,
  starterId: string | undefined,
  game: {
    readonly homers: number;
    readonly homeRunsAllowed: number | null;
    readonly engine: number;
  },
): CareerGameCredits {
  const batting = box.batting.find((line) => line.playerId === playerId);
  return {
    batting: batting
      ? battingCredits(batting, box.details?.batting[playerId], game.homers, game.engine <= 2)
      : null,
    pitching: pitchingCredits(box, playerId, starterId, game),
    fielding: box.fielding?.filter((line) => line.playerId === playerId),
  };
}

function battingCredits(
  { atBats, runs, hits, runsBattedIn, walks, strikeouts }: BattingLine,
  details: BattingDetails | undefined,
  homers: number,
  legacy: boolean,
): CareerBatting {
  return {
    games: 1,
    atBats,
    runs,
    hits,
    runsBattedIn,
    walks,
    strikeouts,
    homeRuns: homers,
    ...extraBases(details, hits, homers),
    ...situationalBatting(details, legacy, atBats + walks),
    groundedIntoDoublePlay: details?.groundedIntoDoublePlay ?? null,
    stolenBases: details?.stolenBases ?? null,
    caughtStealing: details?.caughtStealing ?? null,
  };
}

function extraBases(details: BattingDetails | undefined, hits: number, homers: number) {
  const solelyHomers = hits === homers;
  return {
    doubles: details?.doubles ?? (solelyHomers ? 0 : null),
    triples: details?.triples ?? (solelyHomers ? 0 : null),
    totalBases: details?.totalBases ?? (solelyHomers ? homers * 4 : null),
  };
}

function situationalBatting(
  details: BattingDetails | undefined,
  legacy: boolean,
  appearances: number,
) {
  if (legacy)
    return { plateAppearances: appearances, hitByPitch: 0, sacrificeFlies: 0, sacrificeBunts: 0 };
  return {
    plateAppearances: details?.plateAppearances ?? null,
    hitByPitch: details?.hitByPitch ?? null,
    sacrificeFlies: details?.sacrificeFlies ?? null,
    sacrificeBunts: details?.sacrificeBunts ?? null,
  };
}

function pitchingCredits(
  box: TeamBoxScore,
  playerId: string,
  starterId: string | undefined,
  game: {
    readonly homeRunsAllowed: number | null;
    readonly engine: number;
  },
): CareerPitching | null {
  if (box.pitchingAppearances) {
    const appearance = box.pitchingAppearances.find((player) => player.playerId === playerId);
    if (!appearance) return null;
    const { outs, hits, runs, walks, strikeouts, pitches, started, details } = appearance;
    return {
      appearances: 1,
      starts: Number(started),
      outs,
      hits,
      runs,
      walks,
      strikeouts,
      pitches,
      ...extraPitching(details),
      earnedRuns: details.earnedRuns ?? null,
      hitBatters: details.hitBatters ?? null,
    };
  }
  if (starterId !== playerId) return null;
  const details = box.details?.pitching;
  return {
    ...box.pitching,
    ...extraPitching(details, game.homeRunsAllowed),
    starts: 1,
    appearances: 1,
    earnedRuns: details?.earnedRuns ?? box.pitching.runs,
    hitBatters: game.engine <= 2 ? 0 : (details?.hitBatters ?? null),
  };
}

function extraPitching(details?: Partial<PitcherBoxDetails>, opponentHomers: number | null = null) {
  return {
    homeRunsAllowed: details?.homeRunsAllowed ?? opponentHomers,
    battersFaced: details?.battersFaced ?? null,
    strikes: details?.strikes ?? null,
    groundOuts: details?.groundOuts ?? null,
    airOuts: details?.airOuts ?? null,
  };
}

export function careerTotals() {
  let batting: CareerBatting | null = null;
  let pitching: CareerPitching | null = null;
  let pitchingRecord: PitcherRecord | null = null;
  let missingRecord = false;
  const fielding = new Map<FieldingPosition, FieldingCounts>();
  let fieldingRecorded = false;
  let missingFielding = false;

  return {
    add(credits: CareerGameCredits) {
      if (credits.batting) batting = sumCounts(batting, credits.batting);
      if (credits.pitching) {
        pitching = sumCounts(pitching, credits.pitching);
        if (credits.pitchingRecord)
          pitchingRecord = sumCounts(pitchingRecord, credits.pitchingRecord);
        else missingRecord = true;
      }
      if (credits.fielding === undefined) {
        missingFielding = true;
        return;
      }
      fieldingRecorded = true;
      for (const {
        position,
        games,
        starts,
        outs,
        putouts,
        assists,
        errors,
        doublePlays,
      } of credits.fielding) {
        const line = { games, starts, outs, putouts, assists, errors, doublePlays };
        fielding.set(position, sumCounts(fielding.get(position) ?? null, line));
      }
    },
    read(): CareerTotals {
      const positions: readonly FieldingPosition[] = [
        'P',
        'C',
        '1B',
        '2B',
        '3B',
        'SS',
        'LF',
        'CF',
        'RF',
      ];
      return {
        batting,
        pitching,
        ...(pitchingRecord && { pitchingRecord, pitchingRecordPartial: missingRecord }),
        fielding: positions.flatMap((position) => {
          const counts = fielding.get(position);
          return counts ? [{ position, ...counts }] : [];
        }),
        fieldingAvailability: fieldingRecorded
          ? missingFielding
            ? 'partial'
            : 'recorded'
          : 'unavailable',
      };
    },
  };
}

function sumCounts<T extends Record<keyof T, number | null>>(current: T | null, next: T): T {
  if (!current) return next;
  const combined = { ...current };
  for (const field of Object.keys(next) as (keyof T)[]) {
    const previous = current[field];
    const additional = next[field];
    combined[field] = (
      previous === null || additional === null ? null : previous + additional
    ) as T[keyof T];
  }
  return combined;
}
