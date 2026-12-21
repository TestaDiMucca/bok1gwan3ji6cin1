import type { DatabaseSync } from 'node:sqlite';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { TeamBoxScore } from '#models/game-result';
import {
  gameCredits,
  type CareerGameCredits,
} from '#server/baseball/league/stats/career/career-totals';
import type { LeagueClass } from '#models/league/classification';
import { honorClock } from './clock.ts';

export interface HonorContribution {
  readonly playerId: string;
  readonly seasonId: string;
  readonly leagueId: string;
  readonly tier: LeagueClass;
  readonly ecosystem: import('#models/league/ecosystem').LeagueEcosystem | 'default';
  readonly side: 'away' | 'home';
  readonly phase: 'regular' | 'postseason';
  readonly credits: CareerGameCredits;
}

/** Capture credits while the finalized box and frozen club identities are available. */
export function recordHonorGame(db: DatabaseSync, gameId: string) {
  const clock = honorClock(db, Date.now());
  const row = db
    .prepare(
      `SELECT r.completed_at,r.box_score,r.home_runs_by_batter,run.inputs,g.phase
    FROM league_game_results r JOIN league_game_runs run ON run.game_id=r.game_id
    JOIN scheduled_games g ON g.id=r.game_id
    WHERE r.game_id=? AND r.counts_stats=1 AND r.forfeiting_side IS NULL
      AND NOT EXISTS(SELECT 1 FROM world_honor_games h WHERE h.game_id=r.game_id)`,
    )
    .get(gameId);
  if (!row || Number(row.completed_at) < clock.start) return;
  const frozen = JSON.parse(String(row.inputs)) as FrozenGame;
  if (!frozen.honorContext) return;
  const boxes = JSON.parse(String(row.box_score)) as Record<'away' | 'home', TeamBoxScore>;
  const homers = JSON.parse(String(row.home_runs_by_batter)) as Record<string, number>;
  const evidence: HonorContribution[] = [];
  for (const side of ['away', 'home'] as const) {
    const context = frozen.honorContext[side];
    if (!context) continue;
    const box = boxes[side];
    const opponent = boxes[side === 'away' ? 'home' : 'away'];
    const allowed = opponent.batting.reduce((sum, b) => sum + (homers[b.playerId] ?? 0), 0);
    const ids = new Set([
      ...box.batting.map((b) => b.playerId),
      ...(box.fielding ?? []).map((f) => f.playerId),
      ...(box.pitchingAppearances?.map((p) => p.playerId) ?? [
        frozen.fixture[side].startingPitcher.id,
      ]),
    ]);
    for (const playerId of ids)
      evidence.push({
        ...context,
        side,
        playerId,
        ecosystem: context.ecosystem ?? 'men',
        phase: row.phase as HonorContribution['phase'],
        credits: gameCredits(box, playerId, frozen.fixture[side].startingPitcher.id, {
          homers: homers[playerId] ?? 0,
          homeRunsAllowed: allowed,
          engine: frozen.engine,
        }),
      });
  }
  if (frozen.honorContext.home || frozen.honorContext.away)
    db.prepare('INSERT INTO world_honor_games VALUES(?,?,?) ON CONFLICT DO NOTHING').run(
      gameId,
      Number(row.completed_at),
      JSON.stringify(evidence),
    );
}
