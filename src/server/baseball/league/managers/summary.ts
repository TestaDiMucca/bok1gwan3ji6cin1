import type { DatabaseSync } from 'node:sqlite';

/** The receipt makes finalization and history backfill safe to retry. */
export function rollupManagerGame(db: DatabaseSync, gameId: string): void {
  if (!db.isTransaction) throw new Error('Manager rollups require a transaction.');
  const game = db
    .prepare(
      `SELECT g.season_id,g.away_season_id,g.home_team_id,g.away_team_id,g.phase,r.manager_moves,d.winner,run.inputs
    FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id JOIN decided_league_games d ON d.game_id=g.id
    JOIN league_game_runs run ON run.game_id=g.id WHERE r.game_id=?`,
    )
    .get(gameId);
  if (!game) return;
  if (
    !db
      .prepare('INSERT INTO manager_stats_receipts(game_id) VALUES(?) ON CONFLICT DO NOTHING')
      .run(gameId).changes
  )
    return;
  if (!game.manager_moves || !game.winner) return;
  const moves = JSON.parse(String(game.manager_moves)) as Record<string, Record<string, number>>;
  const frozen = JSON.parse(String(game.inputs)) as import('#server/baseball/simulation/games/playback').FrozenGame;
  const insert =
    db.prepare(`INSERT INTO manager_stats (season_id,team_id,manager_id,phase,games,wins,losses,opening_changes,tactical_moves,substitutions,mandatory_changes,lineup_changes,rotation_changes)
    VALUES(?,?,?,?,1,?,?,?,?,0,?,?,?)
    ON CONFLICT(season_id,team_id,manager_id,phase) DO UPDATE SET games=games+1,wins=wins+excluded.wins,losses=losses+excluded.losses,
      opening_changes=opening_changes+excluded.opening_changes,tactical_moves=tactical_moves+excluded.tactical_moves,
      mandatory_changes=mandatory_changes+excluded.mandatory_changes,
      lineup_changes=lineup_changes+excluded.lineup_changes,rotation_changes=rotation_changes+excluded.rotation_changes`);
  for (const side of ['away', 'home'] as const) {
    const season = String(
      side === 'away' ? (game.away_season_id ?? game.season_id) : game.season_id,
    );
    const team = String(side === 'away' ? game.away_team_id : game.home_team_id);
    const data = moves[side];
    if (!data) continue;
    const managerId = managerForGame(db, frozen, side, season, team);
    if (!managerId) continue;
    insert.run(
      season,
      team,
      String(managerId),
      String(game.phase),
      Number(game.winner === side),
      Number(game.winner !== side),
      ...moveValues(data),
    );
  }
}

function managerForGame(
  db: DatabaseSync,
  frozen: import('#server/baseball/simulation/games/playback').FrozenGame,
  side: 'away' | 'home',
  season: string,
  team: string,
) {
  const card = frozen.fixture?.[side];
  if (card?.actingCoachId || card?.managerAbsent) return undefined;
  return (
    card?.manager?.id ??
    db
      .prepare('SELECT manager_id FROM season_managers WHERE season_id=? AND team_id=?')
      .get(season, team)?.manager_id
  );
}

export function backfillManagerStats(db: DatabaseSync, limit = 50): number {
  const rows = db
    .prepare(
      `SELECT r.game_id FROM league_game_results r LEFT JOIN manager_stats_receipts m ON m.game_id=r.game_id
    WHERE m.game_id IS NULL ORDER BY r.completed_at,r.game_id LIMIT ?`,
    )
    .all(Math.min(50, limit));
  for (const row of rows) rollupManagerGame(db, String(row.game_id));
  return rows.length;
}

function moveValues(data: Record<string, number>) {
  return [
    'openingChanges',
    'tacticalMoves',
    'mandatoryChanges',
    'lineupChanges',
    'rotationChanges',
  ].map((key) => data[key] ?? 0);
}
