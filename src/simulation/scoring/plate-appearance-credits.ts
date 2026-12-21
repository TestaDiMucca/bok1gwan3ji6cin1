import type {
  GamePosition,
  PlateAppearanceEvent,
  PlayAction,
  PlayOutcome,
} from '#models/game-result';
import { isHit } from '#simulation/rules/play-resolution';

type Bases = GamePosition['bases'];

export interface PlateAppearanceScoringContext {
  readonly basesBefore: Bases;
  readonly outsBefore: number;
  readonly basesAfter: Bases;
  readonly reconstruct: (bases: Bases, outs: number) => ScoringResolution;
}

export interface ScoringResolution {
  readonly bases: Bases;
  readonly outsRecorded: number;
  readonly scoredPlayerIds: readonly string[];
  readonly outcome?: PlayOutcome;
  readonly actions?: readonly PlayAction[];
}

export function plateAppearanceCredits(
  play: PlateAppearanceEvent,
  context?: PlateAppearanceScoringContext,
) {
  const { outcome, scoredPlayerIds } = play;
  const walks = Number(outcome === 'walk');
  const runs = scoredPlayerIds.length;
  const hitByPitch = Number(context !== undefined && outcome === 'hitByPitch');
  const catcherInterference = Number(outcome === 'catcherInterference');
  const sacrificeFlies = Number(context !== undefined && outcome === 'sacrificeFly');
  const sacrificeBunts = Number(context !== undefined && outcome === 'sacrificeBunt');
  return {
    atBats: 1 - walks - hitByPitch - catcherInterference - sacrificeFlies - sacrificeBunts,
    hits: Number(isHit(outcome)),
    walks,
    strikeouts: Number(outcome === 'strikeout'),
    runs,
    runsBattedIn: runsBattedIn(play, context),
    hitByPitch,
    sacrificeFlies,
    sacrificeBunts,
    groundedIntoDoublePlay: Number(
      context !== undefined && outcome === 'doublePlay' && play.contact?.kind === 'groundBall',
    ),
  };
}

function runsBattedIn(play: PlateAppearanceEvent, context?: PlateAppearanceScoringContext): number {
  if (play.contact?.infieldFlyError) return 0;
  if ((play.contact?.obstruction || play.contact?.plateBlock) && context) {
    const clean = context.reconstruct(context.basesBefore, context.outsBefore);
    return play.scoredPlayerIds.filter((id) => clean.scoredPlayerIds.includes(id)).length;
  }
  if (play.contact?.wallError && context)
    return context.reconstruct(context.basesBefore, context.outsBefore).scoredPlayerIds.length;
  if (play.uncaughtThirdStrike) return 0;
  if (play.outcome === 'doublePlay' || play.outcome === 'triplePlay') return 0;
  if (!context || play.outcome !== 'reachedOnError') return play.scoredPlayerIds.length;

  const runner = context.basesBefore[2];
  return Number(
    context.outsBefore < 2 &&
      runner !== null &&
      play.scoredPlayerIds.includes(runner) &&
      context.reconstruct(context.basesBefore, context.outsBefore).scoredPlayerIds.includes(runner),
  );
}
