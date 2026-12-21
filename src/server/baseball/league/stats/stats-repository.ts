import type { DatabaseSync } from 'node:sqlite';
import type { LeagueDivision } from '#models/league/league';
import type {
  DivisionStandings,
  PlayerSeasonStats,
  SeasonBatting,
  SeasonPitching,
} from '#models/league/league-stats';
import type { PlayoffSeed } from '#models/league/playoffs';
import type { Position } from '#models/exhibition';
import type { PlayerTraits } from '#models/player-profile';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { recordedSeasonPlayers } from './career/season-players.ts';

interface RecordRow {
  teamId: string;
  wins: number;
  losses: number;
  runsFor: number;
  runsAgainst: number;
}

export function readRecords(database: DatabaseSync, seasonId: string): Map<string, RecordRow> {
  // Filter each calendar before aggregating. The general records view groups every season.
  const rows = database
    .prepare(
      `WITH sides AS (
        SELECT g.home_team_id AS teamId,d.winner='home' AS won,d.winner='away' AS lost,
          d.home_runs AS scored,d.away_runs AS allowed
        FROM scheduled_games g JOIN decided_league_games d ON d.game_id=g.id
        WHERE g.season_id=? AND g.phase='regular'
        UNION ALL
        SELECT g.away_team_id,d.winner='away',d.winner='home',d.away_runs,d.home_runs
        FROM scheduled_games g JOIN decided_league_games d ON d.game_id=g.id
        WHERE g.season_id=? AND g.away_season_id IS NULL AND g.phase='regular'
        UNION ALL
        SELECT g.away_team_id,d.winner='away',d.winner='home',d.away_runs,d.home_runs
        FROM scheduled_games g JOIN decided_league_games d ON d.game_id=g.id
        WHERE g.away_season_id=? AND g.phase='regular'
      )
      SELECT teamId,coalesce(sum(won),0) AS wins,coalesce(sum(lost),0) AS losses,
        sum(scored) AS runsFor,sum(allowed) AS runsAgainst FROM sides GROUP BY teamId`,
    )
    .all(seasonId, seasonId, seasonId) as unknown as RecordRow[];
  return new Map(rows.map((row) => [row.teamId, row]));
}

export function divisionStandings(
  divisions: readonly LeagueDivision[],
  records: ReadonlyMap<string, Pick<RecordRow, 'wins' | 'losses'> & Partial<RecordRow>>,
  seeds: readonly PlayoffSeed[] = [],
): DivisionStandings[] {
  const seedByTeam = new Map(
    seeds.map(({ team, seed, berth, tiebreak }) => [team.id, { seed, berth, tiebreak }]),
  );
  return divisions.map(({ id, name, teams }) => {
    const ranked = teams
      .map((team) => {
        const { wins = 0, losses = 0, runsFor = 0, runsAgainst = 0 } = records.get(team.id) ?? {};
        const played = wins + losses;
        return {
          team: { ...team, record: { wins, losses } },
          wins,
          losses,
          runsFor,
          runsAgainst,
          percentage: played > 0 ? wins / played : null,
        };
      })
      .sort(
        (a, b) =>
          b.wins - b.losses - (a.wins - a.losses) ||
          (b.percentage ?? 0) - (a.percentage ?? 0) ||
          a.team.name.localeCompare(b.team.name),
      );
    const leader = ranked[0];
    return {
      id,
      name,
      clubs: ranked.map((club) => ({
        ...club,
        gamesBack: (leader.wins - club.wins + club.losses - leader.losses) / 2,
        playoffSeed: seedByTeam.get(club.team.id),
      })),
    };
  });
}

const gameSides = `
  WITH games AS (
    SELECT r.box_score, r.home_runs_by_batter, run.inputs, g.calendar_season_id AS seasonId,
           g.season_id AS homeSeasonId, coalesce(g.away_season_id, g.season_id) AS awaySeasonId
    FROM league_game_results r JOIN season_schedule g ON g.id = r.game_id
    JOIN league_game_runs run ON run.game_id = r.game_id
    WHERE g.calendar_season_id = ? AND g.phase = 'regular' AND r.counts_stats=1
  ), sides(side) AS (VALUES ('away'), ('home'))
`;

const ownSides = `JOIN sides s ON g.seasonId = CASE s.side WHEN 'home' THEN g.homeSeasonId ELSE g.awaySeasonId END`;

const battingExtras = [
  'intentionalWalks',
  'plateAppearances',
  'hitByPitch',
  'sacrificeFlies',
  'sacrificeBunts',
  'groundedIntoDoublePlay',
  'stolenBases',
  'caughtStealing',
] as const;
const completeSums = (columns: readonly string[]) =>
  columns
    .map((column) => `CASE WHEN count(*) = count(${column}) THEN sum(${column}) END AS ${column}`)
    .join(',\n         ');

const battingQuery = (singlePlayer: boolean) => `${gameSides}, lines AS (
  SELECT b.value AS stats, coalesce(g.home_runs_by_batter ->> (b.value ->> '$.playerId'), 0) AS homers,
         g.box_score -> ('$.' || s.side || '.details.batting') -> (b.value ->> '$.playerId') AS details,
         coalesce(g.inputs ->> '$.engine', 1) IN (1, 2) AS legacy
  FROM games g ${ownSides}
  CROSS JOIN json_each(g.box_score, '$.' || s.side || '.batting') b
  ${singlePlayer ? "WHERE (b.value ->> '$.playerId') = ?" : ''}
), credits AS (
  SELECT stats, homers,
         coalesce(details ->> '$.totalBases', CASE WHEN stats ->> '$.hits' = 0 THEN 0 END) AS totalBases,
         CASE WHEN legacy THEN (stats ->> '$.atBats') + (stats ->> '$.walks')
              ELSE details ->> '$.plateAppearances' END AS plateAppearances,
         CASE WHEN legacy THEN 0 ELSE details ->> '$.hitByPitch' END AS hitByPitch,
         CASE WHEN legacy THEN 0 ELSE details ->> '$.sacrificeFlies' END AS sacrificeFlies,
         CASE WHEN legacy THEN 0 ELSE details ->> '$.sacrificeBunts' END AS sacrificeBunts,
         details ->> '$.groundedIntoDoublePlay' AS groundedIntoDoublePlay,
         details ->> '$.intentionalWalks' AS intentionalWalks,
         details ->> '$.stolenBases' AS stolenBases, details ->> '$.caughtStealing' AS caughtStealing
  FROM lines
)
  SELECT stats ->> '$.playerId' AS id, count(*) AS games,
         sum(stats ->> '$.atBats') AS atBats, sum(stats ->> '$.runs') AS runs,
         sum(stats ->> '$.hits') AS hits, sum(stats ->> '$.runsBattedIn') AS runsBattedIn,
         sum(stats ->> '$.walks') AS walks, sum(stats ->> '$.strikeouts') AS strikeouts, sum(homers) AS homeRuns,
         ${completeSums(['totalBases', ...battingExtras])}
  FROM credits GROUP BY id
`;

const pitchingQuery = (singlePlayer: boolean) => `${gameSides}, lines AS (
   SELECT a.value ->> '$.playerId' AS id, a.value AS stats, a.value ->> '$.started' AS started,
          a.value ->> '$.details.earnedRuns' AS earnedRuns, a.value ->> '$.details.hitBatters' AS hitBatters,
          CASE WHEN g.box_score ->> ('$.' || s.side || '.details.scoringVersion') >= 4 THEN coalesce(a.value ->> '$.details.wildPitches',0) END AS wildPitches,
          CASE WHEN g.box_score ->> ('$.' || s.side || '.details.scoringVersion') >= 4 THEN coalesce(a.value ->> '$.details.balks',0) END AS balks,
          CASE WHEN g.box_score ->> ('$.' || s.side || '.details.scoringVersion') >= 4 THEN coalesce(a.value ->> '$.details.pickoffs',0) END AS pickoffs
   FROM games g ${ownSides} CROSS JOIN json_each(g.box_score, '$.' || s.side || '.pitchingAppearances') a
   UNION ALL
   SELECT g.inputs ->> ('$.fixture.' || s.side || '.startingPitcher.id'),
          g.box_score -> ('$.' || s.side || '.pitching') AS stats,
          1 AS started,
          coalesce(g.box_score ->> ('$.' || s.side || '.details.pitching.earnedRuns'),
                   g.box_score ->> ('$.' || s.side || '.pitching.runs')) AS earnedRuns,
          CASE WHEN coalesce(g.inputs ->> '$.engine', 1) IN (1, 2) THEN 0
               ELSE g.box_score ->> ('$.' || s.side || '.details.pitching.hitBatters') END AS hitBatters,
          CASE WHEN g.box_score ->> ('$.' || s.side || '.details.scoringVersion') >= 4 THEN coalesce(g.box_score ->> ('$.' || s.side || '.details.pitching.wildPitches'),0) END AS wildPitches,
          CASE WHEN g.box_score ->> ('$.' || s.side || '.details.scoringVersion') >= 4 THEN coalesce(g.box_score ->> ('$.' || s.side || '.details.pitching.balks'),0) END AS balks,
          CASE WHEN g.box_score ->> ('$.' || s.side || '.details.scoringVersion') >= 4 THEN coalesce(g.box_score ->> ('$.' || s.side || '.details.pitching.pickoffs'),0) END AS pickoffs
   FROM games g ${ownSides} WHERE json_type(g.box_score, '$.' || s.side || '.pitchingAppearances') IS NULL
  )
  SELECT id, count(*) AS appearances, sum(started) AS starts, sum(stats ->> '$.outs') AS outs, sum(stats ->> '$.hits') AS hits,
         sum(stats ->> '$.runs') AS runs, sum(stats ->> '$.walks') AS walks,
         sum(stats ->> '$.strikeouts') AS strikeouts, sum(stats ->> '$.pitches') AS pitches,
         ${completeSums(['earnedRuns', 'hitBatters', 'wildPitches', 'balks', 'pickoffs'])}
  FROM lines WHERE id IS NOT NULL ${singlePlayer ? 'AND id = ?' : ''} GROUP BY id
`;

interface PlayerRow {
  id: string;
  name: string;
  role: 'batter' | 'pitcher';
  teamId: string;
  teamName: string;
  location: string;
  abbreviation: string;
  firstName: string | null;
  lastName: string | null;
  position: Position | null;
  traits: string | null;
}

export const emptyBatting: SeasonBatting = {
  games: 0,
  atBats: 0,
  hits: 0,
  homeRuns: 0,
  totalBases: 0,
  runs: 0,
  runsBattedIn: 0,
  walks: 0,
  strikeouts: 0,
  plateAppearances: 0,
  hitByPitch: 0,
  sacrificeFlies: 0,
  sacrificeBunts: 0,
  groundedIntoDoublePlay: null,
  stolenBases: null,
  caughtStealing: null,
};
export const emptyPitching: SeasonPitching = {
  starts: 0,
  outs: 0,
  hits: 0,
  runs: 0,
  walks: 0,
  strikeouts: 0,
  pitches: 0,
  earnedRuns: null,
  hitBatters: 0,
};

export function readPlayerStats(
  database: DatabaseSync,
  seasonId: string,
  playerId?: string,
): PlayerSeasonStats[] {
  const singlePlayer = playerId !== undefined;
  const parameters = singlePlayer ? [seasonId, playerId] : [seasonId];
  const roster = database
    .prepare(
      `
    SELECT p.id, p.player ->> '$.name' AS name, p.player ->> '$.firstName' AS firstName, p.player ->> '$.lastName' AS lastName,
           p.player ->> '$.position' AS position, ${singlePlayer ? "p.player -> '$.traits'" : 'NULL'} AS traits,
           p.role, t.id AS teamId, t.name AS teamName, t.location, t.abbreviation
    FROM club_roster p JOIN teams t ON t.id = p.team_id JOIN divisions d ON d.id = t.division_id
    JOIN season_clubs sc ON sc.team_id=t.id WHERE sc.season_id = ? ${singlePlayer ? 'AND p.id = ?' : ''}
      AND EXISTS(SELECT 1 FROM seasons selected WHERE selected.id=sc.season_id AND selected.number=(SELECT max(number) FROM seasons WHERE league_id=selected.league_id))
      AND NOT EXISTS(SELECT 1 FROM season_playoffs playoff WHERE playoff.season_id=sc.season_id AND playoff.champion_team_id IS NOT NULL)
    ORDER BY p.id
  `,
    )
    .all(...parameters) as unknown as PlayerRow[];
  const combined = new Map(roster.map((player) => [player.id, player]));
  for (const player of recordedSeasonPlayers(database, seasonId, singlePlayer, playerId))
    combined.set(player.id, player);
  const seasonPlayers = [...combined.values()];
  const battingByPlayer =
    seasonPlayers.length > 0
      ? statLines<SeasonBatting>(database, battingQuery(singlePlayer), parameters)
      : new Map<string, SeasonBatting>();
  const pitchingByPlayer =
    seasonPlayers.length > 0
      ? statLines<SeasonPitching>(database, pitchingQuery(singlePlayer), parameters)
      : new Map<string, SeasonPitching>();
  return seasonPlayers.map(
    ({
      id,
      name,
      firstName,
      lastName,
      position,
      traits,
      role,
      teamId,
      teamName,
      location,
      abbreviation,
    }) => {
      const batting = battingByPlayer.get(id) ?? (role === 'batter' ? emptyBatting : null);
      return {
        ...displayPlayerName({
          id,
          name,
          firstName: firstName ?? undefined,
          lastName: lastName ?? undefined,
        }),
        position: role === 'batter' ? (position ?? undefined) : batting ? 'P' : undefined,
        ...(traits && { traits: JSON.parse(traits) as PlayerTraits }),
        team: { id: teamId, name: teamName, location, abbreviation },
        batting,
        pitching: pitchingByPlayer.get(id) ?? (role === 'pitcher' ? emptyPitching : null),
      };
    },
  );
}

function statLines<T>(
  database: DatabaseSync,
  query: string,
  parameters: readonly string[],
): Map<string, T> {
  const rows = database.prepare(query).all(...parameters) as unknown as (T & { id: string })[];
  return new Map(rows.map(({ id, ...line }) => [id, line as T]));
}
