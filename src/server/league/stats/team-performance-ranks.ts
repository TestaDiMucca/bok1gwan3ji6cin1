import type { DatabaseSync } from 'node:sqlite';
import type { TeamSeasonForm } from '#models/league/league-stats';
import type { TeamPerformanceMetric, TeamPerformanceStats } from '#models/league/team-performance';
import { teamPerformanceStats } from '#helpers/statistics/team-performance-stats';
import { storedSummary, summarySeasonLines } from './roster-summary.ts';
import { teamFormRow } from './team-form.ts';

type Ranks = Partial<Record<TeamPerformanceMetric, { place: number; tied: boolean }>>;

export function readTeamPerformanceRanks(db: DatabaseSync, teamId: string, leagueId: string) {
  const rows = db
    .prepare(
      `SELECT sc.season_id,sc.team_id AS club_id,f.*,t.batting,t.pitching,t.batting_missing,t.pitching_missing
       FROM season_clubs target JOIN seasons s ON s.id=target.season_id
       JOIN season_clubs sc ON sc.season_id=s.id
       LEFT JOIN stats_team_form f ON f.season_id=sc.season_id AND f.team_id=sc.team_id
       LEFT JOIN stats_team_totals t ON t.season_id=sc.season_id AND t.team_id=sc.team_id AND t.phase='regular'
       WHERE target.team_id=? AND s.league_id=?`,
    )
    .all(teamId, leagueId);
  const seasons = new Map<string, { id: string; values: MetricValues }[]>();
  for (const row of rows) {
    const lines = row.batting == null ? undefined : summarySeasonLines(storedSummary(row));
    const values = metricValues(
      teamPerformanceStats(lines?.batting, lines?.pitching),
      row.team_id == null ? null : teamFormRow(row),
      Boolean(lines?.batting),
    );
    const season = seasons.get(String(row.season_id)) ?? [];
    season.push({ id: String(row.club_id), values });
    seasons.set(String(row.season_id), season);
  }
  return new Map([...seasons].map(([id, clubs]) => [id, rankTeam(clubs, teamId)]));
}

type MetricValues = Record<TeamPerformanceMetric, number | null>;

function metricValues(
  stats: TeamPerformanceStats,
  form: TeamSeasonForm | null,
  hasBatting: boolean,
): MetricValues {
  const games = form ? form.wins + form.losses : 0;
  const percentage = games ? form!.wins / games : null;
  const lastTenGames = form ? form.lastTen.wins + form.lastTen.losses : 0;
  return {
    record: percentage,
    percentage,
    lastTen: lastTenGames ? form!.lastTen.wins / lastTenGames : null,
    streak: games ? (form!.streak.winning ? 1 : -1) * form!.streak.games : null,
    runDifferential: games ? form!.runDifferential : null,
    homeRuns: hasBatting ? stats.homeRuns : null,
    average: stats.average == null ? null : Number(stats.average.toFixed(3)),
    ops: stats.ops == null ? null : Number(stats.ops.toFixed(3)),
    era: stats.era == null ? null : -Number(stats.era.toFixed(2)),
    whip: stats.whip == null ? null : -Number(stats.whip.toFixed(2)),
  };
}

function rankTeam(clubs: { id: string; values: MetricValues }[], teamId: string): Ranks {
  const target = clubs.find((club) => club.id === teamId);
  if (!target) return {};
  const ranks: Ranks = {};
  for (const metric of Object.keys(target.values) as TeamPerformanceMetric[]) {
    const value = target.values[metric];
    if (value == null) continue;
    const others = clubs.filter((club) => club.values[metric] != null);
    ranks[metric] = {
      place: 1 + others.filter((club) => club.values[metric]! > value).length,
      tied: others.filter((club) => club.values[metric] === value).length > 1,
    };
  }
  return ranks;
}
