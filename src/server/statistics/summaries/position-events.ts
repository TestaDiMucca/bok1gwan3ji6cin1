import type { DatabaseSync } from 'node:sqlite';
import type { GameEvent, TeamBoxScore } from '#models/game-result';

export function readPositionEvents(
  db: DatabaseSync,
  gameId: string,
  boxes: { away: TeamBoxScore; home: TeamBoxScore },
  engine: number,
): GameEvent[] {
  if (engine < 5 || (boxes.away.fielding && boxes.home.fielding)) return [];
  return db
    .prepare('SELECT event FROM league_game_events WHERE game_id=? ORDER BY sequence')
    .all(gameId)
    .map((row) => JSON.parse(String(row.event)) as GameEvent);
}
