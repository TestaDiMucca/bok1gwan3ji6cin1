import type { DatabaseSync } from 'node:sqlite';
import type { LeagueDivision, LeagueTeamSummary } from '#models/league/league';
import type {
  DirectoryLeague,
  DirectoryTeam,
  TeamFilterLeague,
} from '#models/league/team-directory';
import { divisionStandings } from '#server/baseball/league/stats/stats-repository';
import { readTeamForm } from '#server/baseball/league/stats/team-form';

type TeamRow = LeagueTeamSummary & {
  divisionId: string;
  divisionName: string;
  leagueName: string;
  everEnrolled: number;
};

export function readTeamFilterOptions(db: DatabaseSync): TeamFilterLeague[] {
  const rows = db
    .prepare(
      `SELECT l.id AS leagueId,l.name AS leagueName,l.classification,t.id AS teamId,t.name AS teamName
     FROM leagues l JOIN divisions d ON d.league_id=l.id JOIN teams t ON t.division_id=d.id
     WHERE l.competition_kind='ordinary' AND l.archived=0
     ORDER BY l.name COLLATE NOCASE,l.id,t.name COLLATE NOCASE,t.id`,
    )
    .all();
  const leagues = new Map<string, TeamFilterLeague & { teams: { id: string; name: string }[] }>();
  for (const row of rows) {
    const id = String(row.leagueId);
    let league = leagues.get(id);
    if (!league) {
      league = {
        id,
        name: String(row.leagueName),
        classification: row.classification as TeamFilterLeague['classification'],
        teams: [],
      };
      leagues.set(id, league);
    }
    league.teams.push({ id: String(row.teamId), name: String(row.teamName) });
  }
  return [...leagues.values()];
}

export function readTeamDirectory(db: DatabaseSync): DirectoryLeague[] {
  const leagues = db
    .prepare(
      "SELECT id,name,classification,ecosystem,color,logo_id AS logoId FROM leagues WHERE competition_kind='ordinary' AND archived=0 ORDER BY name COLLATE NOCASE,id",
    )
    .all();
  const teams = db
    .prepare(
      `SELECT t.id,t.name,t.abbreviation,coalesce(c.name,t.location) AS location,
      t.primary_color AS primaryColor,t.secondary_color AS secondaryColor,t.logo_id AS logoId,
      d.id AS divisionId,d.name AS divisionName,d.league_id AS leagueId,l.name AS leagueName,
      EXISTS(SELECT 1 FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id WHERE sc.team_id=t.id AND s.schedule_published=1) AS everEnrolled
    FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
    LEFT JOIN world_cities c ON c.id=t.city_id
    WHERE l.competition_kind='ordinary' AND l.archived=0
    ORDER BY l.name COLLATE NOCASE,l.id,d.ordinal,t.ordinal,t.id`,
    )
    .all() as unknown as TeamRow[];
  const season = db.prepare(
    `SELECT id FROM seasons WHERE league_id=? AND schedule_published=1 ORDER BY number DESC LIMIT 1`,
  );
  const members = db.prepare('SELECT team_id FROM season_clubs WHERE season_id=?');
  return leagues
    .map((league) => {
      const leagueTeams = teams.filter((team) => team.leagueId === league.id);
      const divisions: LeagueDivision[] = [];
      for (const team of leagueTeams) {
        let division = divisions.find((entry) => entry.id === team.divisionId);
        if (!division) {
          division = { id: team.divisionId, name: team.divisionName, teams: [] };
          divisions.push(division);
        }
        (division.teams as LeagueTeamSummary[]).push(team);
      }
      const seasonId = season.get(league.id)?.id;
      const results =
        typeof seasonId === 'string'
          ? new Map(readTeamForm(db, seasonId).map((form) => [form.teamId, form]))
          : undefined;
      const enrolled = new Set(
        typeof seasonId === 'string' ? members.all(seasonId).map((row) => String(row.team_id)) : [],
      );
      const ranks = results
        ? divisionStandings(
            divisions.map((division) => ({
              ...division,
              teams: division.teams.filter((team) => enrolled.has(team.id)),
            })),
            results,
          )
        : [];
      return {
        id: String(league.id),
        name: String(league.name),
        classification: league.classification as LeagueTeamSummary['classification'],
        ecosystem: league.ecosystem as DirectoryLeague['ecosystem'],
        color: league.color as string | undefined,
        logoId: league.logoId as string | null,
        divisions: divisions.map((division) => ({
          ...division,
          teams: division.teams.map((team) =>
            directoryTeam(
              team,
              ranks.find((entry) => entry.id === division.id)?.clubs ?? [],
              enrolled.has(team.id),
              Boolean(seasonId) && !(team as TeamRow).everEnrolled,
            ),
          ),
        })),
      };
    })
    .filter((league) => league.divisions.length > 0);
}

function directoryTeam(
  team: LeagueTeamSummary,
  clubs: ReturnType<typeof divisionStandings>[number]['clubs'],
  enrolled: boolean,
  pending: boolean,
): DirectoryTeam {
  const { id, name, abbreviation, location, primaryColor, secondaryColor, logoId, leagueId } = team;
  const identity = {
    id,
    name,
    abbreviation,
    location,
    primaryColor,
    secondaryColor,
    logoId,
    leagueId,
  };
  const index = clubs.findIndex((club) => club.team.id === team.id);
  if (!enrolled || index < 0) return { ...identity, ...(pending && { pending: true }) };
  const standing = clubs[index];
  const hasGames = standing.wins + standing.losses > 0;
  const same = (other: typeof standing) =>
    other.gamesBack === standing.gamesBack && other.percentage === standing.percentage;
  const first = clubs.findIndex(same);
  return {
    ...identity,
    record: { wins: standing.wins, losses: standing.losses },
    ...(hasGames && { divisionPlace: first + 1, tied: clubs.filter(same).length > 1 }),
  };
}
