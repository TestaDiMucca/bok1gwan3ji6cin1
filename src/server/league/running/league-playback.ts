import { postgameReviewWrites } from '#server/league/analysis/postgame';
import type { BattingSide } from '#models/game-result';
import { createPlayback, type FrozenGame } from '#server/games/playback';
import { opposite } from '#simulation/rules/substitutions/active-clubs';
import { createPitchingDecisionScorer } from '#simulation/scoring/pitching/pitching-decisions';

export function createLeaguePlayback(frozen: FrozenGame) {
  const playback = createPlayback(frozen);
  const scorer = createPitchingDecisionScorer(frozen.fixture);

  function advance() {
    const before = playback.snapshot();
    const event = playback.advance();
    if (event) {
      const after = playback.snapshot();
      const fielding = opposite(event.batting);
      // Rule 9.17(c) considers earned runs that scored during the outing, including those charged to a predecessor.
      const earned =
        event.play?.scoredPlayerIds.length ||
        event.incident?.actions.some((action) => action.type === 'advance' && action.to === 4)
          ? earnedRuns(after, fielding) - earnedRuns(before, fielding)
          : 0;
      scorer.record(event, before.position, after.position, earned);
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
    reviewWrites: (id: string) => {
      const snapshot = playback.snapshot();
      return snapshot.status === 'final' ? postgameReviewWrites(id, frozen, snapshot.result) : [];
    },
  };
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
