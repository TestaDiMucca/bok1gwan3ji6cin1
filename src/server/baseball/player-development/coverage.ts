import type { DatabaseSync } from 'node:sqlite';
import type { LeagueBatter } from '#models/league/league';
import { readTeamRoster } from '#server/baseball/league/repository';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { fieldingPositions, startingCard } from '#server/baseball/league/game/starting-card';
import { assignmentGameContext } from '#server/baseball/farms/assignments/game-context';
import { StartingCardUnavailable } from '#errors/custom-errors';
import type { Positions } from './policy.ts';

/** Check the next legal starting card with the proposed permanent positions. */
export function permitsPositionRemoval(
  db: DatabaseSync,
  team: string,
  player: string,
  positions: Positions,
  now: number,
) {
  if (positions.position === 'P') return false;
  const position = positions.position;
  const roster = readTeamRoster(db, team);
  if (!roster) return false;
  const project = (p: LeagueBatter) => ({
    ...p,
    superUtilityActive: false,
    ...(p.id === player && {
      position,
      secondaryPositions: positions.secondaryPositions,
      trainedPositions: positions.trainedPositions,
    }),
  });
  const next = {
    ...roster,
    lineup: roster.lineup.map(project),
    bench: roster.bench.map(project),
    injuredList: readInjuredList(db, team),
  };
  const context = assignmentGameContext(db, team, now);
  try {
    const card = startingCard(next, 0, context.dh, context.recent, context.workload);
    return (
      card.lineup.length === 9 &&
      fieldingPositions.every((p) => card.lineup.some((s) => s.position === p))
    );
  } catch (error) {
    if (!(error instanceof StartingCardUnavailable)) throw error;
    return false;
  }
}
