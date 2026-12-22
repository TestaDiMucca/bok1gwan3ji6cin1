import { createVisualTracker } from '#server/baseball/statistics/summaries/visual-evidence';
import { createSituationalTracker } from '#server/baseball/statistics/summaries/situational';
import { postgameReviewWrites } from '#server/baseball/league/analysis/postgame';
import type { BattingSide } from '#models/game-result';
import { createPlayback, type FrozenGame } from '#server/baseball/simulation/games/playback';
import { opposite } from '#simulation/rules/substitutions/active-clubs';
import { createPitchingDecisionScorer } from '#simulation/scoring/pitching/pitching-decisions';
import type { GameEvent, GamePosition } from '#models/game-result';
import type { GameOptions } from '#simulation/game-v3';
import type { TacticUse } from '#models/discipline';
import type { WriteOperation } from '#server/infrastructure/storage/write-queue';

export function createLeaguePlayback(
  frozen: FrozenGame,
  observer?: {
    onPitchDecision?: GameOptions['onPitchDecision'];
    record: (event: GameEvent, before: GamePosition) => void;
  },
) {
  const uses = new Map<string, TacticUse>();
  const playback = createPlayback(frozen, {
    onPitchDecision: observer?.onPitchDecision,
    onTacticUse: (events) => {
      for (const event of events) {
        const key = JSON.stringify([event.actorId, event.tactic]);
        if (!uses.get(key)?.managerId) uses.set(key, event);
      }
    },
  });
  const scorer = createPitchingDecisionScorer(frozen.fixture);
  const situational = createSituationalTracker();
  const visual = createVisualTracker({
    away: frozen.fixture.away.startingPitcher.id,
    home: frozen.fixture.home.startingPitcher.id,
  });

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
      visual.record(event);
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
    visualStats: () => (playback.snapshot().status === 'final' ? visual.finish() : undefined),
    situationalStats: () => {
      const snapshot = playback.snapshot();
      return snapshot.status === 'final' ? situational.finish(snapshot.result) : undefined;
    },
    reviewWrites: (id: string): WriteOperation[] => {
      const snapshot = playback.snapshot();
      if (snapshot.status !== 'final') return [];
      return [
        ...postgameReviewWrites(id, frozen, snapshot.result),
        ...(frozen.disciplineService || frozen.fixture.discipline
          ? [{ disciplineGame: { gameId: id, uses: [...uses.values()] } }]
          : []),
      ];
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
