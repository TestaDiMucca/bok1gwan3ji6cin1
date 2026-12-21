import type { ExhibitionTeam } from '#models/exhibition';
import type { BattedBall } from '#models/game-result';
import type { RangeFieldingTuning } from '#simulation/models/fielding-tuning';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import type { AdvancedPlayContext } from './advanced-plays.ts';
import { finalizeLiveBall, type TimedPlayAction } from './live-ball-rulings.ts';

export function recordInsideParkRunners(
  contact: BattedBall,
  context: AdvancedPlayContext,
  offense: ExhibitionTeam,
  tuning: RangeFieldingTuning,
): BattedBall {
  const race = contact.insidePark;
  if (!race) return contact;
  const times: Record<string, number> = {};
  let next = race.runnerHomeMs;
  // Lead runners cannot be passed on the bases.
  for (const [index, id] of context.bases.entries()) {
    if (!id) continue;
    const speed = boundedRating(offense.lineup.find((player) => player.id === id)?.traits?.speed);
    const legs = 3 - index;
    const leg = tuning.ground.runnerMs / (1 + tuning.speedEffect * speed);
    next = Math.min(next - 1, legs * leg + (legs - 1) * tuning.ground.exchangeMs);
    times[id] = Math.max(0, next);
  }
  return { ...contact, insidePark: { ...race, runnerHomeTimes: times } };
}

export function settleInsidePark(contact: BattedBall, context: AdvancedPlayContext) {
  const race = contact.insidePark;
  if (!race?.runnerHomeTimes) return;
  const runs: TimedPlayAction[] = Object.entries(race.runnerHomeTimes)
    .filter(([playerId]) => context.bases.includes(playerId))
    .map(([playerId, atMs]) => ({ atMs, action: { type: 'run', playerId } }));
  const batter: TimedPlayAction =
    race.result === 'safe'
      ? { atMs: race.runnerHomeMs, action: { type: 'run', playerId: context.batterId } }
      : {
          atMs: race.tagMs,
          action: { type: 'out', playerId: context.batterId, base: 4, kind: 'tag' },
        };
  const play = finalizeLiveBall(
    race.result === 'safe' && !contact.plateBlock ? 'homeRun' : 'triple',
    context,
    [null, null, null],
    [...runs, batter],
    contact.plateBlock
      ? [
          {
            kind: 'obstruction',
            atMs: contact.plateBlock.blockMs,
            playerId: 'C',
            affectedPlayerId: context.batterId,
            base: 4,
          },
        ]
      : [],
  );
  // A third out can end the play before a preceding runner touches home.
  const remaining = context.bases.filter((id): id is string =>
    Boolean(id && !play.scoredPlayerIds.includes(id)),
  );
  return {
    ...play,
    bases: [remaining[0] ?? null, remaining[1] ?? null, remaining[2] ?? null] as const,
  };
}
