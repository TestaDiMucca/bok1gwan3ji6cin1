import { interestNames } from './interests.ts';
import { cityAffinity } from '#helpers/city-affinity';
import type { WorldCity } from '#models/world-enrichment';
import type { DatabaseSync } from 'node:sqlite';
import anyAscii from 'any-ascii';
import type { PlayerCardData, PlayerClub, WorldPlayer } from '#models/player-directory';
import type { PlayerBiography } from '#models/league/league-stats';
import type { Player, LineupPlayer } from '#models/exhibition';
import { readPlayerCareer } from '#server/league/stats/career/career-repository';
import { displayPlayerName } from './display-name.ts';

const query = `SELECT p.id,p.role,p.player,p.retired,t.id AS clubId,t.name AS clubName,
  t.primary_color AS primaryColor,t.secondary_color AS secondaryColor,t.cap_style AS capStyle,t.jersey_style AS jerseyStyle,
  l.id AS leagueId,l.name AS leagueName,l.logo_id AS leagueLogoId,l.color AS leagueColor,l.portrait_caps AS portraitCaps
  FROM players p LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
  LEFT JOIN teams t ON t.id=m.team_id LEFT JOIN divisions d ON d.id=t.division_id LEFT JOIN leagues l ON l.id=d.league_id`;
type Profile = Player &
  PlayerBiography &
  Partial<Pick<LineupPlayer, 'position' | 'secondaryPositions'>>;
type Row = Record<string, unknown>;

function surname(raw: string) {
  const player = displayPlayerName(JSON.parse(raw) as Profile);
  return anyAscii(
    player.lastName?.trim() || player.name.trim().split(/\s+/).at(-1) || '',
  ).toUpperCase();
}

export function readPlayerDirectory(db: DatabaseSync, letter: string, page: number) {
  db.function('player_surname', { deterministic: true }, (raw) => surname(String(raw)));
  const filter =
    letter === 'all'
      ? ''
      : `WHERE CASE WHEN substr(player_surname(p.player),1,1) GLOB '[A-Z]' THEN substr(player_surname(p.player),1,1) ELSE '#' END=?`;
  const parameters = letter === 'all' ? [(page - 1) * 48] : [letter, (page - 1) * 48];
  const rows = db
    .prepare(`${query} ${filter} ORDER BY player_surname(p.player),p.id LIMIT 49 OFFSET ?`)
    .all(...parameters);
  return { letter, entries: rows.slice(0, 48).map(card), hasNext: rows.length > 48 };
}

function club(row: Row): PlayerClub | undefined {
  if (!row.clubId) return undefined;
  return {
    id: String(row.clubId),
    name: String(row.clubName),
    leagueId: String(row.leagueId),
    primaryColor: String(row.primaryColor),
    secondaryColor: String(row.secondaryColor),
    capStyle: row.capStyle as PlayerClub['capStyle'],
    jerseyStyle: row.jerseyStyle as PlayerClub['jerseyStyle'],
    portraitCaps: row.portraitCaps !== 0,
    league: {
      id: String(row.leagueId),
      name: String(row.leagueName),
      logoId: row.leagueLogoId as string | null,
      color: String(row.leagueColor),
    },
  };
}

function card(row: Row): PlayerCardData {
  const player = displayPlayerName(JSON.parse(String(row.player)) as Profile);
  const positions = [
    player.position ?? (row.role === 'pitcher' ? 'P' : ''),
    ...(player.secondaryPositions ?? []),
    player.twoWay && (player.twoWay.role === 'pitcher' ? 'P' : player.twoWay.position),
  ].filter((position): position is string => Boolean(position));
  return {
    id: String(row.id),
    name: player.name,
    positions: [...new Set(positions)],
    artwork: player.portrait,
    height: player.height,
    weight: player.weight,
    team: club(row),
    retired: Boolean(row.retired),
  };
}

export function readPlayerCard(db: DatabaseSync, id: string) {
  const row = db.prepare(`${query} WHERE p.id=?`).get(id);
  return row && card(row);
}

export function readWorldPlayer(db: DatabaseSync, id: string): WorldPlayer | undefined {
  const row = db.prepare(`${query} WHERE p.id=?`).get(id);
  if (!row) return undefined;
  const player = JSON.parse(String(row.player)) as Profile;
  const { nickname, age, height, weight, interests, bats, throws, secondaryPositions } = player;
  const hometown =
    player.hometown ?? (player.birthplace?.kind === 'city' ? player.birthplace.cityId : undefined);
  const city = hometown
    ? db.prepare('SELECT name FROM world_cities WHERE id=?').get(hometown)?.name
    : undefined;
  const league =
    row.leagueId ??
    db
      .prepare(
        `SELECT s.league_id FROM player_memberships m JOIN season_clubs c ON c.team_id=m.team_id
    JOIN seasons s ON s.id=c.season_id WHERE m.player_id=? ORDER BY m.id DESC,s.number DESC LIMIT 1`,
      )
      .get(id)?.league_id;
  return {
    ...card(row),
    traits: player.traits,
    quirks: player.quirks,
    biography: {
      nickname,
      age,
      height,
      weight,
      interests: interestNames(db, interests),
      bats,
      throws,
      secondaryPositions,
      hometown:
        typeof city === 'string'
          ? city
          : player.birthplace?.kind === 'abroad'
            ? player.birthplace.placeName
            : undefined,
      birthplace: player.birthplace,
      hometownId: typeof city === 'string' ? hometown : undefined,
    },
    career: league ? readPlayerCareer(db, id, String(league)) : undefined,
  };
}

export function readCityPlayers(db: DatabaseSync, city: WorldCity, page: number) {
  return db
    .prepare(
      `${query} WHERE coalesce(p.player ->> '$.hometown',p.player ->> '$.birthplace.cityId')=? ORDER BY p.player ->> '$.name',p.id LIMIT 49 OFFSET ?`,
    )
    .all(city.id, (page - 1) * 48)
    .map((row) => ({ ...card(row), affinity: cityAffinity(JSON.parse(String(row.player)), city) }));
}
