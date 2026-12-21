import type { DatabaseSync } from 'node:sqlite';
import type { LeagueDivision, TeamSeasonStanding } from '#models/league/league';
import type {
  PerformancePlayer,
  TeamLeaderMetric,
  TeamPerformance,
  TeamPerformanceSeason,
} from '#models/league/team-performance';
import type { Player } from '#models/exhibition';
import { teamPerformanceStats } from '#helpers/statistics/team-performance-stats';
import { onBasePlusSlugging, earnedRunAverage, whip } from '#helpers/statistics/stat-rates';
import {
  requiredBattingAppearances,
  requiredPitchingOuts,
} from '#helpers/statistics/qualification';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { storedSummary, summarySeasonLines } from './roster-summary.ts';
import { readTeamForm, teamFormRow } from './team-form.ts';
import { divisionStandings } from './stats-repository.ts';
import { readTeamPerformanceRanks } from './team-performance-ranks.ts';

export function readTeamPerformance(
  db: DatabaseSync,
  teamId: string,
  leagueId: string,
): TeamPerformance | null {
  const rows = db
    .prepare(
      `SELECT s.id,s.number,coalesce(s.display_name,'Season '||s.number) AS name,
      sc.division_id,f.*,t.batting,t.pitching,t.batting_missing,t.pitching_missing
    FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id
    JOIN leagues l ON l.id=s.league_id AND l.competition_kind='ordinary'
    LEFT JOIN stats_team_form f ON f.season_id=sc.season_id AND f.team_id=sc.team_id
    LEFT JOIN stats_team_totals t ON t.season_id=sc.season_id AND t.team_id=sc.team_id AND t.phase='regular'
    WHERE sc.team_id=? AND s.league_id=? ORDER BY s.number DESC`,
    )
    .all(teamId, leagueId);
  if (!rows.length) return null;
  const ranks = readTeamPerformanceRanks(db, teamId, leagueId);
  const seasons: TeamPerformanceSeason[] = rows.map((row) => {
    const lines = row.batting == null ? undefined : summarySeasonLines(storedSummary(row));
    return {
      number: Number(row.number),
      name: String(row.name),
      form: row.team_id == null ? null : teamFormRow(row),
      ranks: ranks.get(String(row.id)) ?? {},
      ...teamPerformanceStats(lines?.batting, lines?.pitching),
    };
  });
  const latest = db
    .prepare('SELECT id FROM seasons WHERE league_id=? ORDER BY number DESC LIMIT 1')
    .get(leagueId);
  const current =
    latest?.id === rows[0].id
      ? currentStanding(
          db,
          String(latest.id),
          teamId,
          String(rows[0].name),
          String(rows[0].division_id),
        )
      : null;
  const seasonId = current ? String(latest!.id) : undefined;
  const players = seasonId ? performancePlayers(db, seasonId, teamId) : [];
  const streaks = seasonId ? currentTeamStreaks(db, seasonId, teamId, leagueId) : [];
  return {
    hittingReady: Boolean(
      db.prepare('SELECT ready FROM stats_hitting_backfill WHERE singleton=1').get()?.ready,
    ),
    extraStreaksReady: Boolean(
      db.prepare('SELECT ready FROM stats_extra_streak_backfill WHERE singleton=1').get()?.ready,
    ),
    statsReady: Boolean(
      db.prepare('SELECT ready FROM stats_progress WHERE singleton=1').get()?.ready,
    ),
    seasons,
    current,
    leaders: selectLeaders(players),
    hittingStreaks: streaks
      .filter((s) => s.metric === 'hitting')
      .map(({ player, value }) => ({ ...player, games: value })),
    reachingStreaks: streaks
      .filter((s) => s.metric === 'reaching')
      .map(({ player, value }) => ({ ...player, games: value })),
    scorelessStreaks: streaks
      .filter((s) => s.metric === 'scoreless')
      .map(({ player, value }) => ({ ...player, outs: value })),
    qualityStartStreaks: streaks
      .filter((s) => s.metric === 'quality')
      .map(({ player, value }) => ({ ...player, starts: value })),
    farm: readFarmPerformance(db, teamId),
  };
}

function currentStanding(
  db: DatabaseSync,
  seasonId: string,
  teamId: string,
  seasonName: string,
  divisionId: string,
): TeamPerformance['current'] {
  const division = db
    .prepare('SELECT name FROM season_divisions WHERE season_id=? AND division_id=?')
    .get(seasonId, divisionId);
  if (!division) return null;
  const teams = db
    .prepare(
      `SELECT t.id,t.name,t.location,t.abbreviation FROM season_clubs sc
    JOIN teams t ON t.id=sc.team_id WHERE sc.season_id=? AND sc.division_id=?`,
    )
    .all(seasonId, divisionId)
    .map((t) => ({
      id: String(t.id),
      name: String(t.name),
      location: String(t.location),
      abbreviation: String(t.abbreviation),
    }));
  const forms = new Map(readTeamForm(db, seasonId).map((f) => [f.teamId, f]));
  const records = new Map(
    [...forms].map(([id, f]) => [
      id,
      {
        teamId: id,
        wins: f.wins,
        losses: f.losses,
        runsFor: 0,
        runsAgainst: 0,
      },
    ]),
  );
  return standingForDivision(
    {
      id: divisionId,
      name: String(division.name),
      teams: teams.map((team) => ({
        ...team,
        record: records.get(team.id),
      })),
    },
    teamId,
    seasonName,
  );
}

export function standingForDivision(
  division: LeagueDivision,
  teamId: string,
  seasonName: string,
): TeamSeasonStanding | null {
  const records = new Map(
    division.teams.flatMap((team) =>
      team.record
        ? [[team.id, { teamId: team.id, ...team.record, runsFor: 0, runsAgainst: 0 }] as const]
        : [],
    ),
  );
  const clubs = divisionStandings([division], records)[0].clubs;
  const club = clubs.find(({ team }) => team.id === teamId);
  if (!club) return null;
  const rank = clubs.findIndex(
    (c) => c.wins - c.losses === club.wins - club.losses && c.percentage === club.percentage,
  );
  const tied =
    clubs.filter(
      (c) => c.wins - c.losses === club.wins - club.losses && c.percentage === club.percentage,
    ).length > 1;
  return {
    seasonName,
    wins: club.wins,
    losses: club.losses,
    divisionName: division.name,
    place: rank + 1,
    tied,
  };
}

type Candidate = {
  player: PerformancePlayer;
  metrics: Partial<Record<TeamLeaderMetric, number>>;
};

function performancePlayer(row: Record<string, unknown>): PerformancePlayer {
  const player = displayPlayerName(JSON.parse(String(row.player)) as Player);
  const lines = row.batting == null ? undefined : summarySeasonLines(storedSummary(row));
  return {
    id: String(row.id),
    name: player.name,
    firstName: player.firstName,
    lastName: player.lastName,
    nickname: player.nickname,
    portrait: player.portrait,
    height: player.height,
    weight: player.weight,
    batting: lines?.batting,
    pitching: lines?.pitching,
  };
}

function currentTeamStreaks(db: DatabaseSync, seasonId: string, teamId: string, leagueId: string) {
  return db
    .prepare(
      `WITH streaks AS (
        SELECT player_id,'hitting' AS metric,games AS value FROM stats_current_hitting
        WHERE league_id=? AND phase='regular' AND games>0
        UNION ALL
        SELECT player_id,metric,value FROM stats_current_extra_streaks
        WHERE league_id=? AND phase='regular' AND value>0
      ), ranked AS (
        SELECT c.*,row_number() OVER (PARTITION BY metric ORDER BY value DESC,p.id) AS rank
        FROM streaks c JOIN players p ON p.id=c.player_id AND p.public_known=1
        JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL AND m.team_id=?
      )
      SELECT p.id,p.player,c.metric,c.value,s.batting,s.pitching,s.batting_missing,s.pitching_missing
      FROM ranked c JOIN players p ON p.id=c.player_id
      LEFT JOIN stats_player_totals s ON s.player_id=p.id AND s.season_id=? AND s.team_id=? AND s.phase='regular'
      WHERE c.rank<=5 ORDER BY c.metric,c.rank`,
    )
    .all(leagueId, leagueId, teamId, seasonId, teamId)
    .map((row) => ({
      player: performancePlayer(row),
      metric: String(row.metric),
      value: Number(row.value),
    }));
}

function performancePlayers(db: DatabaseSync, seasonId: string, teamId: string): Candidate[] {
  const rows = db
    .prepare(
      `SELECT p.id,p.player,s.batting,s.pitching,s.batting_missing,s.pitching_missing,
      coalesce(t.games,0) AS club_games
    FROM stats_player_totals s JOIN players p ON p.id=s.player_id AND p.public_known=1
    LEFT JOIN stats_team_totals t ON t.season_id=s.season_id AND t.phase=s.phase AND t.team_id=s.team_id
    WHERE s.season_id=? AND s.team_id=? AND s.phase='regular'`,
    )
    .all(seasonId, teamId);
  return rows.map((row) => {
    const data = storedSummary(row);
    const { batting, pitching } = summarySeasonLines(data);
    const games = Number(row.club_games);
    const metrics: Candidate['metrics'] = {};
    if (
      games > 0 &&
      batting?.plateAppearances != null &&
      batting.plateAppearances >= requiredBattingAppearances(games)
    ) {
      metrics.homeRuns = batting.homeRuns;
      metrics.hits = batting.hits;
      const ops = onBasePlusSlugging(batting, batting.totalBases);
      if (ops != null) metrics.ops = ops;
    }
    if (games > 0 && pitching && pitching.outs >= requiredPitchingOuts(games)) {
      const era = earnedRunAverage(pitching);
      const ratio = whip(pitching);
      if (era != null) metrics.era = era;
      if (ratio != null) metrics.whip = ratio;
      if (!data.pitchingMissing.w) metrics.wins = data.pitching.w ?? 0;
    }
    return { player: performancePlayer(row), metrics };
  });
}

function selectLeaders(players: Candidate[]): TeamPerformance['leaders'] {
  const metrics: TeamLeaderMetric[] = ['homeRuns', 'hits', 'ops', 'era', 'whip', 'wins'];
  return metrics.flatMap((metric) => {
    const eligible = players.filter((p) => p.metrics[metric] != null);
    if (!eligible.length) return [];
    const values = eligible.map((p) => p.metrics[metric]!);
    const value = metric === 'era' || metric === 'whip' ? Math.min(...values) : Math.max(...values);
    const leaders = eligible
      .filter((p) => p.metrics[metric] === value)
      .sort(
        (a, b) =>
          a.player.name.localeCompare(b.player.name) || a.player.id.localeCompare(b.player.id),
      )
      .map(({ player }) => player);
    return [{ metric, value, players: leaders }];
  });
}

function readFarmPerformance(db: DatabaseSync, teamId: string): TeamPerformance['farm'] {
  const row = db
    .prepare(
      `SELECT t.name,CASE WHEN s.id IS NOT NULL THEN coalesce(s.display_name,'Season '||s.number) END AS season_name,
      a.batting,a.pitching,a.batting_missing,a.pitching_missing
    FROM club_farm_links f JOIN teams t ON t.id=f.farm_team_id
    LEFT JOIN stats_team_totals a ON a.team_id=t.id AND a.phase='regular' AND a.season_id=(
      SELECT x.season_id FROM stats_team_totals x JOIN seasons xs ON xs.id=x.season_id
      WHERE x.team_id=t.id AND x.phase='regular' ORDER BY xs.number DESC LIMIT 1)
    LEFT JOIN seasons s ON s.id=a.season_id
    WHERE f.parent_team_id=? AND f.active=1`,
    )
    .get(teamId);
  if (!row) return null;
  if (row.batting == null)
    return {
      name: String(row.name),
      seasonName: null,
      wins: 0,
      losses: 0,
      ...teamPerformanceStats(),
    };
  const data = storedSummary(row);
  const { batting, pitching } = summarySeasonLines(data);
  return {
    name: String(row.name),
    seasonName: String(row.season_name),
    wins: data.pitching.w ?? 0,
    losses: data.pitching.l ?? 0,
    ...teamPerformanceStats(batting, pitching),
  };
}
