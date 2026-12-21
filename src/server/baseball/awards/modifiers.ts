import type { DatabaseSync } from 'node:sqlite';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { GameResult } from '#models/game-result';
import { awardPolicy } from '#data/awards/policy';
import { playedInnings, wasPlayed } from '#server/baseball/league/analysis/postgame';
import { progressModifiers } from '#simulation/differentiation/runtime';

export interface AwardEffect {
  salaryShare: number;
  desirability: number;
}

export function frozenAwardEffect(value: string | null | undefined): AwardEffect | undefined {
  return value ? (JSON.parse(value) as AwardEffect) : undefined;
}

export function awardEffectForCount(count: number): AwardEffect {
  return {
    salaryShare: Math.min(awardPolicy.salaryCap, count * awardPolicy.salaryShare),
    desirability: Math.min(awardPolicy.desirabilityCap, count * awardPolicy.desirability),
  };
}

export function readAwardEffect(db: DatabaseSync, player: string): AwardEffect {
  const row = db
    .prepare('SELECT count(*) AS n FROM award_modifiers WHERE player_id=? AND remaining_innings>0')
    .get(player);
  return awardEffectForCount(Number(row?.n ?? 0));
}

/** Freeze rostered clocks, including reserves, at the same boundary as the game. */
export function freezeAwardClocks(
  db: DatabaseSync,
  teams: readonly string[],
): NonNullable<FrozenGame['awardClocks']> {
  return db
    .prepare(
      `SELECT a.player_id,a.season_id FROM award_modifiers a
    JOIN seasons s ON s.id=a.season_id JOIN player_memberships m ON m.player_id=a.player_id
    WHERE m.ended_at IS NULL AND m.team_id IN (SELECT value FROM json_each(?)) AND a.remaining_innings>0
    AND (NOT EXISTS(SELECT 1 FROM season_playoffs p WHERE p.season_id=s.id AND p.champion_team_id IS NOT NULL)
      OR EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id AND n.number>s.number AND n.schedule_published=1))
    ORDER BY a.player_id,a.season_id`,
    )
    .all(JSON.stringify(teams))
    .map((r) => ({
      playerId: String(r.player_id),
      seasonId: String(r.season_id),
    }));
}

/** Receipts make retries and shared games safe. Only committed, played games consume time. */
export function advanceAwardClocks(db: DatabaseSync, game: string) {
  if (!db.prepare('SELECT 1 FROM award_modifiers WHERE remaining_innings>0 LIMIT 1').get()) return;
  const row = db
    .prepare(
      `SELECT json_extract(inputs,'$.awardClocks') AS clocks,snapshot
    FROM league_game_runs WHERE game_id=? AND json_type(inputs,'$.awardClocks')='array'`,
    )
    .get(game);
  if (!row) return;
  const clocks = JSON.parse(String(row.clocks)) as NonNullable<FrozenGame['awardClocks']>;
  const result = (JSON.parse(String(row.snapshot)) as { result?: GameResult }).result;
  if (!result || !wasPlayed(result)) return;
  const innings = playedInnings(result);
  if (!innings) return;
  for (const { playerId, seasonId } of clocks) {
    const current = db
      .prepare('SELECT remaining_innings FROM award_modifiers WHERE player_id=? AND season_id=?')
      .get(playerId, seasonId);
    const remaining = Number(current?.remaining_innings ?? 0);
    if (!remaining) continue;
    const consumed = Math.min(remaining, innings);
    const receipt = db
      .prepare(
        'INSERT INTO award_modifier_games(game_id,player_id,season_id,innings) VALUES(?,?,?,?) ON CONFLICT DO NOTHING',
      )
      .run(game, playerId, seasonId, consumed);
    if (!receipt.changes) continue;
    const next = progressModifiers(
      [{ kind: 'award', magnitude: 0, remainingInnings: remaining }],
      innings,
    )[0];
    db.prepare(
      'UPDATE award_modifiers SET remaining_innings=? WHERE player_id=? AND season_id=?',
    ).run(next?.remainingInnings ?? 0, playerId, seasonId);
  }
}

export function resetAwards(db: DatabaseSync, seasons: readonly string[]) {
  const ids = JSON.stringify(seasons);
  // Restore clocks from games being removed, including awards from earlier seasons.
  db.prepare(
    `UPDATE award_modifiers SET remaining_innings=min(9,remaining_innings+coalesce((
    SELECT sum(r.innings) FROM award_modifier_games r JOIN scheduled_games g ON g.id=r.game_id
    WHERE r.player_id=award_modifiers.player_id AND r.season_id=award_modifiers.season_id
      AND (g.season_id IN (SELECT value FROM json_each(?)) OR g.away_season_id IN (SELECT value FROM json_each(?)))
    ),0))`,
  ).run(ids, ids);
  db.prepare(
    `DELETE FROM award_modifier_games WHERE game_id IN (SELECT id FROM scheduled_games
    WHERE season_id IN (SELECT value FROM json_each(?)) OR away_season_id IN (SELECT value FROM json_each(?)))`,
  ).run(ids, ids);
  for (const table of ['headlines', 'headline_milestones'])
    db.prepare(
      `DELETE FROM ${table} WHERE id LIKE 'award/%' AND season_id IN (SELECT value FROM json_each(?))`,
    ).run(ids);
  for (const table of ['award_modifiers', 'season_awards', 'award_runs', 'award_roster_members'])
    db.prepare(`DELETE FROM ${table} WHERE season_id IN (SELECT value FROM json_each(?))`).run(ids);
  db.prepare(
    `UPDATE award_roster_tracking SET complete=1,closed=0 WHERE season_id IN (SELECT value FROM json_each(?))`,
  ).run(ids);
  db.prepare(
    `INSERT OR IGNORE INTO award_roster_members SELECT c.season_id,m.team_id,m.player_id
    FROM season_clubs c JOIN player_memberships m ON m.team_id=c.team_id AND m.ended_at IS NULL
    WHERE c.season_id IN (SELECT value FROM json_each(?))`,
  ).run(ids);
}
