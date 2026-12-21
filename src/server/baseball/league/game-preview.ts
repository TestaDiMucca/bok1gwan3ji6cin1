import type { DatabaseSync } from 'node:sqlite';
import { spectatorFixture } from '#server/baseball/simulation/games/spectator-fixture';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { readCurrentSeasons, readDivisions } from '#server/baseball/league/repository';
import { readTeamForm } from '#server/baseball/league/stats/team-form';
import { divisionStandings } from '#server/baseball/league/stats/stats-repository';
import type { GamePhase } from '#models/league/league';
import type { LeagueGamePreview, GamePreviewTeam } from '#models/league/game-preview';
import { adminOpposition } from '#server/baseball/league/analysis/admin-opposition';

interface ScheduledPreviewRow {
  readonly id: string;
  readonly seasonId: string;
  readonly awaySeasonId: string | null;
  readonly homeId: string;
  readonly awayId: string;
  readonly scheduledAt: number | null;
  readonly phase: GamePhase;
  readonly slate: number;
}

export function readLeagueGamePreview(
  db: DatabaseSync,
  gameId: string,
  leagueId: string,
  now = Date.now(),
  includeAdmin = false,
): LeagueGamePreview | undefined {
  if (db.isTransaction) return readPreview(db, gameId, leagueId, now, includeAdmin);
  db.exec('BEGIN DEFERRED');
  try {
    const preview = readPreview(db, gameId, leagueId, now, includeAdmin);
    db.exec('COMMIT');
    return preview;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function readPreview(
  db: DatabaseSync,
  gameId: string,
  leagueId: string,
  now: number,
  includeAdmin: boolean,
): LeagueGamePreview | undefined {
  const fixture = db
    .prepare(
      `SELECT g.id,g.season_id AS seasonId,g.away_season_id AS awaySeasonId,
        g.home_team_id AS homeId,g.away_team_id AS awayId,g.scheduled_at AS scheduledAt,
        g.phase,g.slate FROM season_schedule g JOIN seasons calendar ON calendar.id=g.calendar_season_id
      LEFT JOIN league_game_runs run ON run.game_id=g.id
      WHERE g.id=? AND calendar.league_id=? AND calendar.schedule_published=1
        AND run.game_id IS NULL LIMIT 1`,
    )
    .get(gameId, leagueId) as ScheduledPreviewRow | undefined;
  if (!fixture) return undefined;

  const seasons = new Map(readCurrentSeasons(db).map((season) => [season.id, season]));
  const homeSeason = seasons.get(fixture.seasonId);
  const awaySeason = seasons.get(fixture.awaySeasonId ?? fixture.seasonId);
  if (!homeSeason || !awaySeason) return undefined;
  const frozen = freezeGame(db, seasons, fixture, fixture.slate, undefined, undefined, now);
  const teamSeason = { away: awaySeason, home: homeSeason };
  return {
    ...(includeAdmin && { adminOpposition: adminOpposition(frozen.fixture) }),
    projected: spectatorFixture(frozen.fixture),
    teams: {
      away: readPreviewTeam(db, awaySeason.leagueId, teamSeason.away.id, fixture.awayId),
      home: readPreviewTeam(db, homeSeason.leagueId, teamSeason.home.id, fixture.homeId),
    },
  };
}

function readPreviewTeam(
  db: DatabaseSync,
  leagueId: string,
  seasonId: string,
  teamId: string,
): GamePreviewTeam {
  const forms = readTeamForm(db, seasonId);
  const division = readDivisions(db, leagueId, seasonId).find(({ teams }) =>
    teams.some((team) => team.id === teamId),
  );
  if (!division) throw new Error(`Team ${teamId} is not enrolled in season ${seasonId}.`);
  const records = new Map(
    forms.map((form) => [
      form.teamId,
      {
        teamId: form.teamId,
        wins: form.wins,
        losses: form.losses,
        runsFor: 0,
        runsAgainst: 0,
      },
    ]),
  );
  const standings = divisionStandings([division], records)[0];
  const clubIndex = standings.clubs.findIndex(({ team }) => team.id === teamId);
  const club = standings.clubs[clubIndex];
  if (!club) throw new Error(`Team ${teamId} has no standing in season ${seasonId}.`);
  const tiedClubs = standings.clubs.filter(
    (other) =>
      other.wins - other.losses === club.wins - club.losses && other.percentage === club.percentage,
  );
  const form = forms.find((entry) => entry.teamId === teamId);
  return {
    team: { ...club.team, record: { wins: club.wins, losses: club.losses } },
    record: { wins: club.wins, losses: club.losses },
    lastTen: form?.lastTen ?? { wins: 0, losses: 0 },
    divisionName: division.name,
    place:
      standings.clubs.findIndex(
        (other) =>
          other.wins - other.losses === club.wins - club.losses &&
          other.percentage === club.percentage,
      ) + 1,
    tied: tiedClubs.length > 1,
  };
}
