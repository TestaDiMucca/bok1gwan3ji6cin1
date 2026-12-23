import { readSnapshot } from '#server/infrastructure/storage/database';
import { playerBiography } from '#server/baseball/players/biography/projection';
import { readRetirementLikelihood } from '#server/baseball/offseason/pool/retirement';
import { cityAffinity } from '#helpers/city-affinity';
import type { WorldCity } from '#models/world-enrichment';
import type { DatabaseSync } from 'node:sqlite';
import type {
  PlayerCardData,
  PlayerClub,
  PlayerDirectoryFilters,
  WorldPlayer,
} from '#models/player-directory';
import type { PlayerBiography } from '#models/league/league-stats';
import type { Player, LineupPlayer } from '#models/exhibition';
import { readPlayerCareer } from '#server/baseball/league/stats/career/career-repository';
import { readInjuredPlayerIds } from '#server/baseball/league/workload/injured-list';
import { seasonLabel } from '#server/baseball/league/season-label';
import { displayPlayerName } from './display-name.ts';
import { playerDirectoryConditions } from './directory-filters.ts';
import { readPlayerCivicFavorites } from '#server/world/civic/player-favorites';
import { disciplineHistory } from '#server/baseball/discipline/history';
import { suspendedPlayerIds } from '#server/baseball/discipline/suspensions';

const query = `SELECT p.id,p.role,p.player,p.retired,t.id AS assignmentTeamId,
  CASE WHEN l.competition_kind='farm' THEN pt.id ELSE t.id END AS clubId,
  CASE WHEN l.competition_kind='farm' THEN pt.name ELSE t.name END AS clubName,
  CASE WHEN l.competition_kind='farm' THEN pt.primary_color ELSE t.primary_color END AS primaryColor,
  CASE WHEN l.competition_kind='farm' THEN pt.secondary_color ELSE t.secondary_color END AS secondaryColor,
  CASE WHEN l.competition_kind='farm' THEN pt.cap_style ELSE t.cap_style END AS capStyle,
  CASE WHEN l.competition_kind='farm' THEN pt.jersey_style ELSE t.jersey_style END AS jerseyStyle,
  CASE WHEN l.competition_kind='farm' THEN pl.id ELSE l.id END AS leagueId,
  CASE WHEN l.competition_kind='farm' THEN pl.name ELSE l.name END AS leagueName,
  CASE WHEN l.competition_kind='farm' THEN pl.logo_id ELSE l.logo_id END AS leagueLogoId,
  CASE WHEN l.competition_kind='farm' THEN pl.color ELSE l.color END AS leagueColor,
  CASE WHEN l.competition_kind='farm' THEN pl.portrait_caps ELSE l.portrait_caps END AS portraitCaps,
  l.competition_kind AS competitionKind,fl.active AS farmActive,te.ecosystem
  FROM players p LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
  LEFT JOIN teams t ON t.id=m.team_id LEFT JOIN divisions d ON d.id=t.division_id LEFT JOIN leagues l ON l.id=d.league_id
  LEFT JOIN club_farm_links fl ON fl.farm_team_id=t.id
  LEFT JOIN teams pt ON pt.id=fl.parent_team_id LEFT JOIN divisions pd ON pd.id=pt.division_id
  LEFT JOIN leagues pl ON pl.id=pd.league_id
  LEFT JOIN team_ecosystems te ON te.team_id=t.id`;
type Profile = Player &
  PlayerBiography &
  Partial<Pick<LineupPlayer, 'position' | 'secondaryPositions'>>;
type Row = Record<string, unknown>;

export function readPlayerDirectory(
  db: DatabaseSync,
  letter: string,
  page: number,
  unsignedOnly = false,
  filters: PlayerDirectoryFilters = {},
) {
  const conditions = playerDirectoryConditions(filters);
  const filter = [
    'p.public_known=1',
    ...(letter === 'all' ? [] : ['p.surname_initial=?']),
    ...(unsignedOnly
      ? [
          "NOT EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=p.id AND c.status='active')",
        ]
      : []),
    ...conditions.clauses,
  ].join(' AND ');
  const parameters = [
    ...(letter === 'all' ? [] : [letter.toUpperCase()]),
    ...conditions.values,
    (page - 1) * 48,
  ];
  const rows = db
    .prepare(`${query} WHERE ${filter} ORDER BY p.surname_sort,p.id LIMIT 49 OFFSET ?`)
    .all(...parameters);
  return { letter, entries: cards(db, rows.slice(0, 48)), hasNext: rows.length > 48 };
}

function cards(db: DatabaseSync, rows: Row[]): PlayerCardData[] {
  const ids = rows.map((row) => String(row.id));
  const injured = readInjuredPlayerIds(db, ids);
  const suspended = suspendedPlayerIds(db, ids);
  return rows.map((row) => card(row, injured.has(String(row.id)), suspended.has(String(row.id))));
}

function club(row: Row): PlayerClub | undefined {
  if (!row.clubId) return undefined;
  return {
    ecosystem: row.ecosystem as PlayerClub['ecosystem'],
    id: String(row.clubId),
    name: String(row.clubName),
    leagueId: String(row.leagueId),
    primaryColor: String(row.primaryColor),
    secondaryColor: String(row.secondaryColor),
    capStyle: row.capStyle as PlayerClub['capStyle'],
    jerseyStyle: row.jerseyStyle as PlayerClub['jerseyStyle'],
    portraitCaps: row.portraitCaps !== 0,
    ...(row.competitionKind === 'farm' && {
      assignmentStatus: row.farmActive ? ('farm' as const) : ('reserve' as const),
    }),
    league: {
      id: String(row.leagueId),
      name: String(row.leagueName),
      logoId: row.leagueLogoId as string | null,
      color: String(row.leagueColor),
    },
  };
}

function card(row: Row, injured = false, suspended = false): PlayerCardData {
  const player = displayPlayerName(JSON.parse(String(row.player)) as Profile);
  const positions = [
    player.position ?? (row.role === 'pitcher' ? 'P' : ''),
    ...(player.secondaryPositions ?? []),
    player.twoWay && (player.twoWay.role === 'pitcher' ? 'P' : player.twoWay.position),
  ].filter((position): position is string => Boolean(position));
  return {
    id: String(row.id),
    name: player.name,
    firstName: player.firstName,
    lastName: player.lastName,
    nickname: player.nickname,
    positions: [...new Set(positions)],
    artwork: player.portrait,
    height: player.height,
    weight: player.weight,
    team: club(row),
    retired: Boolean(row.retired),
    ...(injured && { onInjuredList: true }),
    ...(suspended && { suspended: true }),
  };
}

export function readPlayerCard(db: DatabaseSync, id: string) {
  const row = db.prepare(`${query} WHERE p.id=? AND p.public_known=1`).get(id);
  return row && cards(db, [row])[0];
}

export function readWorldPlayer(db: DatabaseSync, id: string): WorldPlayer | undefined {
  return readSnapshot(db, () => worldPlayer(db, id));
}

function worldPlayer(db: DatabaseSync, id: string): WorldPlayer | undefined {
  const row = db.prepare(`${query} WHERE p.id=? AND p.public_known=1`).get(id);
  if (!row) return undefined;
  const player = JSON.parse(String(row.player)) as Profile;
  const league =
    row.leagueId ??
    db
      .prepare(
        `SELECT s.league_id FROM player_memberships m JOIN season_clubs c ON c.team_id=m.team_id
    JOIN seasons s ON s.id=c.season_id WHERE m.player_id=? ORDER BY m.id DESC,s.number DESC LIMIT 1`,
      )
      .get(id)?.league_id;
  const careerLink = db
    .prepare(
      `SELECT 'manager' AS kind,id FROM managers WHERE source_player_id=?
    UNION ALL SELECT 'civic',id FROM civic_figures WHERE source_player_id=?
    UNION ALL SELECT 'coach',id FROM coaches WHERE source_player_id=? LIMIT 1`,
    )
    .get(id, id, id);
  return {
    ...cards(db, [row])[0],
    ...(!row.assignmentTeamId &&
      !row.retired && { retirementLikelihood: readRetirementLikelihood(db, id) }),
    debut: readDebut(db, id),
    traits: player.traits,
    quirks: player.quirks,
    disciplineHistory: disciplineHistory(db, 'player', id),
    favoriteCivicFigures: readPlayerCivicFavorites(db, id),
    ...(careerLink && {
      careerLink: {
        kind: careerLink.kind as 'manager' | 'civic' | 'coach',
        id: String(careerLink.id),
      },
    }),
    biography: playerBiography(db, player),
    career: league ? readPlayerCareer(db, id, String(league)) : undefined,
  };
}

export function readDebut(db: DatabaseSync, id: string): WorldPlayer['debut'] {
  const row = db
    .prepare(
      `SELECT d.team_id AS teamId,coalesce(
    run.inputs ->> CASE WHEN g.home_team_id=d.team_id THEN '$.fixture.home.name' ELSE '$.fixture.away.name' END,
    t.name) AS teamName,s.id AS seasonId,
    s.league_id AS leagueId,s.number,s.seed,s.display_name AS displayName,s.abbreviation
    FROM player_sun_debuts d JOIN seasons s ON s.id=d.season_id JOIN teams t ON t.id=d.team_id
    JOIN scheduled_games g ON g.id=d.game_id JOIN league_game_runs run ON run.game_id=d.game_id
    WHERE d.player_id=?`,
    )
    .get(id);
  if (!row) return undefined;
  return {
    team: { id: String(row.teamId), name: String(row.teamName), leagueId: String(row.leagueId) },
    season: seasonLabel({
      id: String(row.seasonId),
      number: Number(row.number),
      seed: Number(row.seed),
      displayName: row.displayName as string | null,
      abbreviation: row.abbreviation as string | null,
    }),
  };
}

export function readCityPlayers(db: DatabaseSync, city: WorldCity, page: number) {
  const rows = db
    .prepare(
      `${query} WHERE p.public_known=1 AND p.hometown_id=? ORDER BY p.name_sort,p.id LIMIT 49 OFFSET ?`,
    )
    .all(city.id, (page - 1) * 48);
  return cards(db, rows).map((player, index) => ({
    ...player,
    affinity: cityAffinity(JSON.parse(String(rows[index].player)), city),
  }));
}
