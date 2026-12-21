import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { ScoutingReport } from '#models/scouting';
import type { SchedulingMode } from '#models/league/league';
import { evaluateScouting } from './valuation.ts';
import { seasonScoutingInputs } from './season-inputs.ts';
import { scoutingPeriod, type ScoutingGame } from './period.ts';
import { captureScoutingInputs } from './job-inputs.ts';
import { inTransaction, readSnapshot } from '#server/infrastructure/storage/database';
import type { ScoutingInputSnapshot } from './season-inputs.ts';
import { updateCivicFavorites } from '#server/world/civic/favorites';

interface Season {
  id: string;
  league_id: string;
  scheduling_mode: SchedulingMode;
  calendar_time_zone: string;
}

function dueSeasons(db: DatabaseSync, gameId: string) {
  const seasons = db
    .prepare(
      `SELECT s.id,s.league_id,s.scheduling_mode,s.calendar_time_zone
    FROM seasons s JOIN season_schedule g ON g.calendar_season_id=s.id
    WHERE g.id=? AND g.phase='regular'`,
    )
    .all(gameId) as unknown as Season[];
  return seasons.flatMap((season) => {
    const due = dueSeason(db, season, gameId);
    return due ? [{ season, ...due }] : [];
  });
}

function dueSeason(db: DatabaseSync, season: Season, gameId: string) {
  const games = db
    .prepare(
      `SELECT g.id,g.scheduled_at AS scheduledAt,r.completed_at AS completedAt,r.counts_stats AS countsStats
    FROM season_schedule g LEFT JOIN league_game_results r ON r.game_id=g.id
    WHERE g.calendar_season_id=? AND g.phase='regular'`,
    )
    .all(season.id) as unknown as ScoutingGame[];
  const period = scoutingPeriod(games, gameId, season.scheduling_mode, season.calendar_time_zone);
  if (!period) return undefined;
  const previous = db
    .prepare('SELECT games FROM scouting_refreshes WHERE season_id=? AND period=?')
    .get(season.id, period.key);
  if (previous) return undefined;
  return { period, games };
}

/** Queue a frozen report boundary in the same transaction as its final result. */
export function queueScouting(db: DatabaseSync, gameId: string) {
  for (const { season, period, games } of dueSeasons(db, gameId)) {
    const exists = db
      .prepare('SELECT 1 FROM scouting_jobs WHERE season_id=? AND period=?')
      .get(season.id, period.key);
    if (exists) continue;
    const inputs = captureScoutingInputs(db, season.id, games);
    db.prepare(
      `INSERT OR IGNORE INTO scouting_jobs(season_id,league_id,period,games,day,updated_at,inputs)
      VALUES(?,?,?,?,?,?,?)`,
    ).run(
      season.id,
      season.league_id,
      period.key,
      period.games,
      period.day ?? null,
      period.updatedAt,
      JSON.stringify(inputs),
    );
  }
}

/** Synchronous entry point for explicit rebuilds and fixtures. */
export function rollupScouting(db: DatabaseSync, gameId: string): boolean {
  let changed = false;
  for (const { season, period } of dueSeasons(db, gameId)) {
    const evaluations = evaluateScouting(seasonScoutingInputs(db, season.id));
    saveScouting(db, season, period, evaluations);
    changed = true;
  }
  return changed;
}

type Period = NonNullable<ReturnType<typeof scoutingPeriod>>;
type Evaluations = ReturnType<typeof evaluateScouting>;

function saveScouting(
  db: DatabaseSync,
  season: Pick<Season, 'id' | 'league_id'>,
  period: Period,
  evaluations: Evaluations,
) {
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
}

const eligibleJobs = `FROM scouting_jobs j WHERE NOT EXISTS (
  SELECT 1 FROM scouting_jobs earlier WHERE earlier.season_id=j.season_id AND earlier.id<j.id
)`;

export function nextScoutingJobDelay(db: DatabaseSync, now: number): number | undefined {
  const next = db.prepare(`SELECT min(j.next_attempt) AS due ${eligibleJobs}`).get()?.due;
  return next == null ? undefined : Math.max(0, Number(next) - now);
}

/** Prepare one frozen job outside the write lock, then commit its reports and receipt. */
export function finishScoutingJob(db: DatabaseSync, now = Date.now()): boolean {
  const job = db
    .prepare(`SELECT j.* ${eligibleJobs} AND j.next_attempt<=? ORDER BY j.id LIMIT 1`)
    .get(now);
  if (!job) return false;
  const season = { id: String(job.season_id), league_id: String(job.league_id) };
  const period: Period = {
    key: String(job.period),
    games: Number(job.games),
    updatedAt: Number(job.updated_at),
    ...(job.day && { day: String(job.day) }),
  };
  try {
    finishJob(db, job, season, period);
  } catch (error) {
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(Number(job.attempts), 5));
    inTransaction(db, () =>
      db
        .prepare(`UPDATE scouting_jobs SET attempts=attempts+1,next_attempt=? WHERE id=?`)
        .run(now + delay, job.id),
    );
    throw error;
  }
  return true;
}

function finishJob(
  db: DatabaseSync,
  job: Record<string, SQLOutputValue>,
  season: Pick<Season, 'id' | 'league_id'>,
  period: Period,
) {
  const evaluations = readSnapshot(db, () =>
    evaluateScouting(
      seasonScoutingInputs(db, season.id, JSON.parse(String(job.inputs)) as ScoutingInputSnapshot),
    ),
  );
  inTransaction(db, () => {
    if (!db.prepare('SELECT 1 FROM scouting_jobs WHERE id=?').get(job.id)) return;
    const newer = db
      .prepare(
        `SELECT 1 FROM scouting_evaluations WHERE season_id=?
      AND (games>? OR (games=? AND json_extract(public_report,'$.updatedAt')>?)) LIMIT 1`,
      )
      .get(season.id, period.games, period.games, period.updatedAt);
    if (!newer) {
      saveScouting(db, season, period, evaluations);
      updateCivicFavorites(db);
    } else {
      db.prepare(
        `INSERT OR IGNORE INTO scouting_refreshes(season_id,period,games) VALUES (?,?,?)`,
      ).run(season.id, period.key, period.games);
    }
    db.prepare('DELETE FROM scouting_jobs WHERE id=?').run(job.id);
  });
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
