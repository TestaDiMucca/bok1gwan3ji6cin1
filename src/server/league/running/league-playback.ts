import { createSituationalTracker } from '#server/statistics/summaries/situational';
import { postgameReviewWrites } from '#server/league/analysis/postgame';
import type { BattingSide } from '#models/game-result';
import { createPlayback, type FrozenGame } from '#server/games/playback';
import { opposite } from '#simulation/rules/substitutions/active-clubs';
import { createPitchingDecisionScorer } from '#simulation/scoring/pitching/pitching-decisions';
import type { GameEvent, GamePosition } from '#models/game-result';
import type { GameOptions } from '#simulation/game-v3';

export function createLeaguePlayback(
  frozen: FrozenGame,
  observer?: {
    onPitchDecision?: GameOptions['onPitchDecision'];
    record: (event: GameEvent, before: GamePosition) => void;
  },
) {
  const playback = createPlayback(frozen, { onPitchDecision: observer?.onPitchDecision });
  const scorer = createPitchingDecisionScorer(frozen.fixture);
  const situational = createSituationalTracker();

  function advance() {
    const before = playback.snapshot();
    const event = playback.advance();
    if (event) {
      observer?.record(event, before.position);
      const after = playback.snapshot();
      const fielding = opposite(event.batting);
      // Rule 9.17(c) considers earned runs that scored during the outing, including those charged to a predecessor.
      const earned =
        event.play?.scoredPlayerIds.length ||
        event.incident?.actions.some((action) => action.type === 'advance' && action.to === 4)
          ? earnedRuns(after, fielding) - earnedRuns(before, fielding)
          : 0;
      const walkOwner =
        frozen.tuning.staff?.fatigueConsequences && event.play?.outcome === 'walk'
          ? inheritedWalkPitcher(before, after, fielding, event.pitcherId)
          : undefined;
      scorer.record(event, before.position, after.position, earned, walkOwner);
      situational.record(event, before.position, after.position);
    }
    return event;
  }

  function pitchingDecisions() {
    const snapshot = playback.snapshot();
    return snapshot.status === 'final' ? scorer.decisions(snapshot.result) : undefined;
  }

  return {
    ...playback,
    advance,
    pitchingDecisions,
    situationalStats: () => {
      const snapshot = playback.snapshot();
      return snapshot.status === 'final' ? situational.finish(snapshot.result) : undefined;
    },
    reviewWrites: (id: string) => {
      const snapshot = playback.snapshot();
      return snapshot.status === 'final' ? postgameReviewWrites(id, frozen, snapshot.result) : [];
    },
  };
}

function inheritedWalkPitcher(
  before: ReturnType<ReturnType<typeof createPlayback>['snapshot']>,
  after: ReturnType<ReturnType<typeof createPlayback>['snapshot']>,
  side: BattingSide,
  active?: string,
) {
  const old =
    (before.status === 'final' ? before.result : before.boxScore)[side].pitchingAppearances ?? [];
  const current =
    (after.status === 'final' ? after.result : after.boxScore)[side].pitchingAppearances ?? [];
  return current.find(
    (line) =>
      line.playerId !== active &&
      line.walks > (old.find((previous) => previous.playerId === line.playerId)?.walks ?? 0),
  )?.playerId;
}

function earnedRuns(
  snapshot: ReturnType<ReturnType<typeof createPlayback>['snapshot']>,
  side: BattingSide,
) {
  const score = snapshot.status === 'final' ? snapshot.result : snapshot.boxScore;
  return (
    score[side].pitchingAppearances?.reduce(
      (total, { details }) => total + (details.earnedRuns ?? 0),
      0,
    ) ?? 0
  );
}
