import type { DatabaseSync } from 'node:sqlite';
import type { ScoutingReport } from '#models/scouting';
import type { SchedulingMode } from '#models/league/league';
import { evaluateScouting } from './valuation.ts';
import { seasonScoutingInputs } from './season-inputs.ts';
import { scoutingPeriod, type ScoutingGame } from './period.ts';

interface Season {
  id: string;
  league_id: string;
  scheduling_mode: SchedulingMode;
  calendar_time_zone: string;
}

/** Runs in the writer transaction, after the triggering result has been inserted. */
export function rollupScouting(db: DatabaseSync, gameId: string): boolean {
  const seasons = db
    .prepare(
      `SELECT s.id,s.league_id,s.scheduling_mode,s.calendar_time_zone
    FROM seasons s JOIN season_schedule g ON g.calendar_season_id=s.id
    WHERE g.id=? AND g.phase='regular'`,
    )
    .all(gameId) as unknown as Season[];
  return seasons.map((season) => refreshSeason(db, season, gameId)).includes(true);
}

function refreshSeason(db: DatabaseSync, season: Season, gameId: string) {
  const games = db
    .prepare(
      `SELECT g.id,g.scheduled_at AS scheduledAt,r.completed_at AS completedAt,r.counts_stats AS countsStats
    FROM season_schedule g LEFT JOIN league_game_results r ON r.game_id=g.id
    WHERE g.calendar_season_id=? AND g.phase='regular'`,
    )
    .all(season.id) as unknown as ScoutingGame[];
  const period = scoutingPeriod(games, gameId, season.scheduling_mode, season.calendar_time_zone);
  if (!period) return false;
  const previous = db
    .prepare('SELECT games FROM scouting_refreshes WHERE season_id=? AND period=?')
    .get(season.id, period.key);
  if (previous) return false;
  const evaluations = evaluateScouting(seasonScoutingInputs(db, season.id));
  const insert = db.prepare(`INSERT INTO scouting_evaluations
    (season_id,league_id,player_id,grade,games,model_version,public_report,private_evaluation) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(season_id,player_id) DO UPDATE SET grade=excluded.grade,games=excluded.games,
    model_version=excluded.model_version,public_report=excluded.public_report,private_evaluation=excluded.private_evaluation`);
  for (const evaluation of evaluations) {
    const report: ScoutingReport = {
      seasonId: season.id,
      leagueId: season.league_id,
      games: period.games,
      updatedAt: period.updatedAt,
      ...(period.day && { scheduledDay: period.day }),
      ...evaluation.public,
    };
    insert.run(
      season.id,
      season.league_id,
      evaluation.playerId,
      report.total.grade ?? null,
      period.games,
      evaluation.private.version,
      JSON.stringify(report),
      JSON.stringify(evaluation.private),
    );
  }
  db.prepare(
    `INSERT INTO scouting_refreshes(season_id,period,games) VALUES (?,?,?)
    ON CONFLICT(season_id,period) DO UPDATE SET games=excluded.games`,
  ).run(season.id, period.key, period.games);
  return true;
}

/** Select only the public projection; private valuations never enter API models. */
export function readScoutingReport(
  db: DatabaseSync,
  leagueId: string,
  playerId: string,
  number?: number,
): ScoutingReport | undefined {
  const season = db
    .prepare(
      `SELECT id FROM seasons WHERE league_id=? AND schedule_published=1
    AND (? IS NULL OR number=?) ORDER BY number DESC LIMIT 1`,
    )
    .get(leagueId, number ?? null, number ?? null);
  if (!season) return undefined;
  const row = db
    .prepare('SELECT public_report FROM scouting_evaluations WHERE season_id=? AND player_id=?')
    .get(String(season.id), playerId);
  return row ? (JSON.parse(String(row.public_report)) as ScoutingReport) : undefined;
}
