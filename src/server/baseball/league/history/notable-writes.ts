import type { NotableGameTracking } from '#models/game-result';
import type { WriteStatement } from '#server/infrastructure/storage/write-queue';

export function notableGameWrites(gameId: string, tracking: NotableGameTracking): WriteStatement[] {
  return [
    {
      sql: `INSERT INTO notable_game_tracking(game_id,status,fielders_complete) VALUES (?,?,?)
    ON CONFLICT(game_id) DO NOTHING`,
      values: [gameId, tracking.status, Number(tracking.fieldersComplete)],
    },
    ...tracking.plays.map((play): WriteStatement => ({
      sql: `INSERT INTO notable_plays(game_id,kind,side,team_id,sequence,inning,player_id,pitcher_ids) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(game_id,kind,side,sequence) DO NOTHING`,
      values: [
        gameId,
        play.kind,
        play.side,
        play.teamId,
        play.sequence,
        play.inning,
        play.playerId ?? null,
        play.pitcherIds ? JSON.stringify(play.pitcherIds) : null,
      ],
    })),
  ];
}
