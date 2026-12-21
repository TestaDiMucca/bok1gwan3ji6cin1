import type { ExhibitionFixture, ExhibitionTeam } from '#models/exhibition';
import type { GameResult, TeamBoxScore } from '#models/game-result';
import { participation } from '#server/baseball/statistics/summaries/participation';

/** Use recorded entries and actions, including runners and fielders who never batted. */
export function decisionParticipants(
  boxes: { away: TeamBoxScore; home: TeamBoxScore },
  context: { fixture?: ExhibitionFixture; result?: GameResult; engine?: number } = {},
) {
  const used = new Set<string>();
  for (const side of ['away', 'home'] as const) {
    const club =
      context.fixture?.[side] ??
      ({ lineup: [], startingPitcher: { id: '' } } as unknown as ExhibitionTeam);
    for (const id of participation(
      boxes[side],
      club,
      context.result,
      side,
      context.engine ?? 8,
      [],
    ).keys())
      if (id) used.add(id);
  }
  return used;
}
