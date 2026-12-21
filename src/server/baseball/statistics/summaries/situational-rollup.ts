import type { DatabaseSync } from 'node:sqlite';
import type { GameResult, TeamBoxScore } from '#models/game-result';
import type { SituationalStats } from './situational.ts';
import type { MetricCounts } from './summary-model.ts';

/** Commit the additional credits once, in the same transaction as the final. */
export function rollupSituational(db: DatabaseSync, gameId: string, totals?: SituationalStats) {
  if (!db.isTransaction) throw new Error('Statistics rollups require a transaction.');
  const row = db
    .prepare(
      `SELECT g.season_id,g.away_season_id,g.phase,g.away_team_id,g.home_team_id,l.competition_kind,
    r.box_score,r.counts_stats FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
    JOIN stats_receipts receipt ON receipt.game_id=r.game_id
    JOIN seasons season ON season.id=g.season_id JOIN leagues l ON l.id=season.league_id WHERE r.game_id=?`,
    )
    .get(gameId);
  if (!row) return false;
  if (
    !db
      .prepare('INSERT INTO stats_situational_receipts(game_id) VALUES(?) ON CONFLICT DO NOTHING')
      .run(gameId).changes
  )
    return false;
  if (!row.counts_stats) return true;
  const boxes = JSON.parse(String(row.box_score)) as Pick<GameResult, 'away' | 'home'>;
  for (const side of ['away', 'home'] as const) {
    const teamId = String(side === 'away' ? row.away_team_id : row.home_team_id);
    const seasonId = String(
      side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id,
    );
    const keys = [seasonId, String(row.phase), teamId];
    const batting = totals?.[side].batting ?? {};
    const pitching = totals?.[side].pitching ?? historicalFinishes(boxes[side]);
    const teamBatting: MetricCounts = {};
    const teamPitching: MetricCounts = {};
    for (const [id, line] of Object.entries(batting)) {
      add(db, 'stats_player_totals', [...keys, id], 'batting', line);
      accumulate(teamBatting, line);
    }
    for (const [id, line] of Object.entries(pitching)) {
      add(db, 'stats_player_totals', [...keys, id], 'pitching', line);
      accumulate(teamPitching, line);
    }
    add(db, 'stats_team_totals', keys, 'batting', teamBatting);
    add(db, 'stats_team_totals', keys, 'pitching', teamPitching);
  }
  db.prepare(
    'UPDATE stats_progress SET revision=revision+1,ordinary_revision=ordinary_revision+? WHERE singleton=1',
  ).run(Number(row.competition_kind === 'ordinary'));
  return true;
}

function historicalFinishes(box: TeamBoxScore): Record<string, { gf: number }> {
  const appearances = box.pitchingAppearances;
  if (!appearances?.length) return {};
  const last = [...appearances]
    .reverse()
    .find(
      (p) =>
        p.pitches > 0 || p.outs > 0 || (p.details.balks ?? 0) > 0 || (p.details.pickoffs ?? 0) > 0,
    );
  if (!last) return {};
  return Object.fromEntries(
    appearances.map((p) => [
      p.playerId,
      { gf: Number(p.playerId === last.playerId && !p.started) },
    ]),
  );
}

function accumulate(target: MetricCounts, line: Record<string, number>) {
  for (const [key, value] of Object.entries(line)) {
    const metric = key as keyof MetricCounts;
    target[metric] = (target[metric] ?? 0) + value;
  }
}

function add(
  db: DatabaseSync,
  table: 'stats_player_totals' | 'stats_team_totals',
  keys: string[],
  field: 'batting' | 'pitching',
  line: Record<string, number>,
) {
  if (!Object.keys(line).length) return;
  const where =
    table === 'stats_player_totals'
      ? 'season_id=? AND phase=? AND team_id=? AND player_id=?'
      : 'season_id=? AND phase=? AND team_id=?';
  const row = db.prepare(`SELECT ${field} FROM ${table} WHERE ${where}`).get(...keys);
  if (!row) return;
  const counts = JSON.parse(String(row[field])) as MetricCounts;
  accumulate(counts, line);
  db.prepare(`UPDATE ${table} SET ${field}=? WHERE ${where}`).run(JSON.stringify(counts), ...keys);
}
