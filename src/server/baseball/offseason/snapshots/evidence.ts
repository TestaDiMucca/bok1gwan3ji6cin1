import type { DatabaseSync } from 'node:sqlite';
import type { LeagueClass } from '#models/league/classification';
import type { ScoutingReport } from '#models/scouting';
import type { TeamBoxScore } from '#models/game-result';
import type { ExhibitionTeam } from '#models/exhibition';
import type { ScoutingEvaluation } from '#server/baseball/league/scouting/valuation';
import { careerTotals, gameCredits } from '#server/baseball/league/stats/career/career-totals';
import type { CareerTotals } from '#models/league/league-stats';

export interface FrozenEvidenceSource {
  readonly seasonId: string;
  readonly leagueId: string;
  readonly classification: LeagueClass;
  readonly modelVersion: string;
  readonly completedAt: number;
  readonly report: ScoutingReport;
  readonly valuation: ScoutingEvaluation['private'];
}
export interface CompletedEvidence extends FrozenEvidenceSource {
  readonly sample: ReturnType<typeof sampleCoverage>;
}

/** Completed ordinary regular seasons only. Scrub has no rows in these tables. */
export function latestCompletedEvidence(
  db: DatabaseSync,
  playerId: string,
): CompletedEvidence | null {
  const source = freezeCompletedEvidenceSources(db, [playerId]).get(playerId);
  return source ? materializeFrozenEvidence(db, playerId, source) : null;
}

/** One consistent bulk read freezes report payloads, not just mutable evaluation row IDs. */
export function freezeCompletedEvidenceSources(
  db: DatabaseSync,
  playerIds: readonly string[],
): ReadonlyMap<string, FrozenEvidenceSource | null> {
  const sources = new Map<string, FrozenEvidenceSource | null>(playerIds.map((id) => [id, null]));
  if (!playerIds.length) return sources;
  const rows = db
    .prepare(
      `WITH relevant AS (
        SELECT DISTINCT season_id FROM scouting_evaluations WHERE player_id IN(SELECT value FROM json_each($players))
      ), completed AS (
        SELECT s.id,s.number,s.classification,max(r.completed_at) AS completedAt
        FROM relevant JOIN seasons s ON s.id=relevant.season_id JOIN season_schedule g ON g.calendar_season_id=s.id AND g.phase='regular'
        LEFT JOIN league_game_results r ON r.game_id=g.id
        WHERE s.schedule_published=1 GROUP BY s.id HAVING count(*)=count(r.game_id)
      ), ranked AS (
        SELECT e.*,c.classification,c.completedAt,row_number() OVER(
          PARTITION BY e.player_id ORDER BY c.completedAt DESC,c.number DESC,c.id DESC) AS ordinal
        FROM scouting_evaluations e JOIN completed c ON c.id=e.season_id
        WHERE e.player_id IN(SELECT value FROM json_each($players))
      ) SELECT * FROM ranked WHERE ordinal=1`,
    )
    .all({ $players: JSON.stringify(playerIds) });
  for (const row of rows)
    sources.set(String(row.player_id), {
      seasonId: String(row.season_id),
      leagueId: String(row.league_id),
      classification: row.classification as LeagueClass,
      modelVersion: String(row.model_version),
      completedAt: Number(row.completedAt),
      report: JSON.parse(String(row.public_report)) as ScoutingReport,
      valuation: JSON.parse(String(row.private_evaluation)) as ScoutingEvaluation['private'],
    });
  return sources;
}

/** Completed source games are immutable; the frozen report cutoff fixes the sample boundary. */
export function materializeFrozenEvidence(
  db: DatabaseSync,
  playerId: string,
  source: FrozenEvidenceSource,
): CompletedEvidence {
  return {
    ...source,
    sample: sampleCoverage(db, playerId, source.seasonId, source.report.updatedAt),
  };
}

function sampleCoverage(db: DatabaseSync, playerId: string, seasonId: string, cutoff: number) {
  const total = careerTotals();
  const rows = db
    .prepare(
      `SELECT g.season_id,g.away_season_id,r.box_score,r.home_runs_by_batter,run.inputs
    FROM season_schedule g JOIN league_game_results r ON r.game_id=g.id JOIN league_game_runs run ON run.game_id=g.id
    WHERE g.calendar_season_id=? AND g.phase='regular' AND r.counts_stats=1 AND r.completed_at<=?
      AND instr(r.box_score,json_quote(?))>0 ORDER BY g.slate,g.calendar_slot,g.id`,
    )
    .all(seasonId, cutoff, playerId);
  for (const row of rows) {
    const frozen = JSON.parse(String(row.inputs)) as {
      fixture: { away: ExhibitionTeam; home: ExhibitionTeam };
      engine?: number;
    };
    const boxes = JSON.parse(String(row.box_score)) as { away: TeamBoxScore; home: TeamBoxScore };
    const homers = JSON.parse(String(row.home_runs_by_batter)) as Record<string, number>;
    for (const side of ['away', 'home'] as const) {
      const credited = side === 'home' ? row.season_id : (row.away_season_id ?? row.season_id);
      if (credited !== seasonId) continue;
      const club = frozen.fixture[side];
      const box = boxes[side];
      if (!recorded(box, club, playerId)) continue;
      const opponent = boxes[side === 'home' ? 'away' : 'home'];
      total.add(
        gameCredits(box, playerId, club.startingPitcher.id, {
          engine: frozen.engine ?? 1,
          homers: homers[playerId] ?? 0,
          homeRunsAllowed: opponent.batting.reduce(
            (sum, line) => sum + (homers[line.playerId] ?? 0),
            0,
          ),
        }),
      );
    }
  }
  return sampleResult(total.read());
}

function sampleResult(read: CareerTotals) {
  return {
    plateAppearances: read.batting?.plateAppearances ?? null,
    pitchingOuts: read.pitching?.outs ?? null,
    fieldingOuts:
      read.fieldingAvailability === 'unavailable'
        ? null
        : read.fielding.reduce((sum, line) => sum + line.outs, 0),
    fieldingChances:
      read.fieldingAvailability === 'unavailable'
        ? null
        : read.fielding.reduce((sum, line) => sum + line.putouts + line.assists + line.errors, 0),
    fieldingCoverage: read.fieldingAvailability,
  };
}

function recorded(box: TeamBoxScore, club: ExhibitionTeam, id: string) {
  return (
    box.batting.some((line) => line.playerId === id) ||
    box.pitchingAppearances?.some((line) => line.playerId === id) ||
    box.fielding?.some((line) => line.playerId === id) ||
    (!box.pitchingAppearances && club.startingPitcher.id === id)
  );
}
