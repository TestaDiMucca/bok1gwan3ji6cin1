import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { GameEvent } from '#models/game-result';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { spectatorFixture } from '#server/baseball/simulation/games/spectator-fixture';
import { displaySnapshotNames } from '#server/baseball/players/display-name';

export function readAllStarGame(db: DatabaseSync, id: string, after?: number) {
  const row = db
    .prepare(
      `SELECT a.*,s.number FROM all_star_games a
    JOIN seasons s ON s.id=a.season_id WHERE a.id=? AND a.status IN ('playing','final')`,
    )
    .get(id);
  if (!row) return undefined;
  const events = db
    .prepare(
      `SELECT event FROM all_star_events WHERE game_id=? AND sequence>?
    ORDER BY sequence`,
    )
    .all(id, after ?? Math.max(0, Number(row.cursor) - 40));
  return {
    snapshot: displaySnapshotNames(
      spectatorFixture(
        JSON.parse(String(row.snapshot)) as ExhibitionSnapshot,
      ) as ExhibitionSnapshot,
    ),
    cursor: Number(row.cursor),
    events: events.map((e) => JSON.parse(String(e.event)) as GameEvent),
    historyAvailable:
      Boolean(db.prepare('SELECT 1 FROM all_star_events WHERE game_id=? LIMIT 1').get(id)) ||
      !row.cursor,
    phase: 'regular' as const,
    seasonNumber: Number(row.number),
  };
}

export function allStarContext(db: DatabaseSync, id: string, league: string) {
  return db
    .prepare(
      `SELECT 'regular' AS phase,s.number AS seasonNumber,
    b.logo_id AS logoId,coalesce(b.accent,l.accent) AS accent,coalesce(b.color,l.color) AS color
    FROM all_star_games a JOIN seasons s ON s.id=a.season_id JOIN leagues l ON l.id=s.league_id
    LEFT JOIN season_league_branding b ON b.season_id=s.id
    WHERE a.id=? AND s.league_id=? AND a.status IN ('playing','final')`,
    )
    .get(id, league);
}

export function readAllStarWork(db: DatabaseSync) {
  return db
    .prepare(
      `SELECT a.id,a.status,a.cursor,a.frozen,a.snapshot,s.league_id
    FROM all_star_games a JOIN seasons s ON s.id=a.season_id
    WHERE a.status IN ('pending','playing') AND s.schedule_published=1 AND s.playback_paused=0
    ORDER BY s.number,a.id`,
    )
    .all()
    .map((r) => ({
      id: String(r.id),
      status: String(r.status),
      cursor: Number(r.cursor),
      frozen: r.frozen ? (JSON.parse(String(r.frozen)) as FrozenGame) : undefined,
      snapshot: r.snapshot ? (JSON.parse(String(r.snapshot)) as ExhibitionSnapshot) : undefined,
      league: String(r.league_id),
    }));
}

export function replayAllStar(frozen: FrozenGame, cursor: number, saved: ExhibitionSnapshot) {
  const playback = createPlayback(frozen);
  for (let i = 0; i < cursor; i++) {
    if (playback.snapshot().status === 'final')
      throw new Error('All-Star replay ended before its checkpoint.');
    playback.advance();
  }
  if (JSON.stringify(playback.snapshot()) !== JSON.stringify(saved))
    throw new Error('All-Star replay does not match its checkpoint.');
  return playback;
}
