import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionTeam, Player, Position } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';
import { gamePlayers } from '#helpers/game-players';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';

export interface SeasonPlayerRow {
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

/** Recorded club context remains available after releases and cross-league moves. */
export function recordedSeasonPlayers(
  db: DatabaseSync,
  seasonId: string,
  includeTraits: boolean,
  playerId?: string,
): SeasonPlayerRow[] {
  const rows = db
    .prepare(
      `SELECT g.season_id,g.away_season_id,g.home_team_id,g.away_team_id,run.inputs,r.box_score
    FROM season_schedule g JOIN league_game_results r ON r.game_id=g.id JOIN league_game_runs run ON run.game_id=g.id
    WHERE g.calendar_season_id=? AND g.phase='regular' AND r.counts_stats=1
    ORDER BY r.completed_at,g.slate,g.calendar_slot,g.id`,
    )
    .all(seasonId);
  const players = new Map<string, SeasonPlayerRow>();
  for (const row of rows) {
    const fixture = JSON.parse(String(row.inputs)).fixture as {
      away: ExhibitionTeam;
      home: ExhibitionTeam;
    };
    const boxes = JSON.parse(String(row.box_score)) as { away: TeamBoxScore; home: TeamBoxScore };
    for (const side of ['away', 'home'] as const) {
      if ((side === 'home' ? row.season_id : (row.away_season_id ?? row.season_id)) !== seasonId)
        continue;
      const club = fixture?.[side];
      const box = boxes[side];
      if (!usableClub(club, box)) continue;
      const ids = new Set([
        ...box.batting.map((line) => line.playerId),
        ...(box.fielding ?? []).map((line) => line.playerId),
        ...(box.pitchingAppearances?.map((line) => line.playerId) ?? [club.startingPitcher.id]),
      ]);
      for (const profile of gamePlayers(club)) {
        if (!ids.has(profile.id) || !wantedPlayer(profile.id, playerId)) continue;
        const teamId = String(side === 'home' ? row.home_team_id : row.away_team_id);
        players.set(profile.id, seasonPlayer(profile, club, box, teamId, includeTraits));
      }
    }
  }
  return [...players.values()];
}

function wantedPlayer(id: string, requested: string | undefined) {
  return requested === undefined || id === requested;
}

function usableClub(club: ExhibitionTeam | undefined, box: TeamBoxScore | undefined): boolean {
  return Boolean(club?.startingPitcher && Array.isArray(club.lineup) && box?.batting);
}

function seasonPlayer(
  profile: Player,
  club: ExhibitionTeam,
  box: TeamBoxScore,
  teamId: string,
  includeTraits: boolean,
): SeasonPlayerRow {
  const person = profile as Player & { position?: Position };
  return {
    id: person.id,
    name: person.name,
    firstName: person.firstName ?? null,
    lastName: person.lastName ?? null,
    role:
      person.id === club.startingPitcher.id ||
      box.pitchingAppearances?.some((line) => line.playerId === person.id)
        ? 'pitcher'
        : 'batter',
    position: person.position ?? null,
    traits: includeTraits ? JSON.stringify(person.traits ?? null) : null,
    teamId,
    teamName: club.name,
    location: (club as ExhibitionTeam & { location?: string }).location ?? '',
    abbreviation: club.abbreviation,
  };
}

export function historicalRoster(db: DatabaseSync, seasonId: string) {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM seasons s WHERE s.id=? AND (
    s.number<(SELECT max(number) FROM seasons WHERE league_id=s.league_id) OR
    EXISTS(SELECT 1 FROM season_playoffs p WHERE p.season_id=s.id AND p.champion_team_id IS NOT NULL))`,
      )
      .get(seasonId),
  );
}

export function frozenSeasonRoster(db: DatabaseSync, seasonId: string, teamId: string) {
  const rows = db
    .prepare(
      `SELECT run.inputs,CASE WHEN g.home_team_id=$team THEN 'home' ELSE 'away' END AS side
    FROM scheduled_games g JOIN league_game_runs run ON run.game_id=g.id
    WHERE (g.home_team_id=$team AND g.season_id=$season) OR
      (g.away_team_id=$team AND coalesce(g.away_season_id,g.season_id)=$season)
    ORDER BY g.slate,g.slot,g.id`,
    )
    .all({ $team: teamId, $season: seasonId });
  const people = new Map<string, { profile: LeagueBatter | LeaguePitcher; pitcher: boolean }>();
  const starts = new Set<string>();
  let latest: ExhibitionTeam | undefined;
  for (const row of rows) {
    const club = JSON.parse(String(row.inputs)).fixture[String(row.side)] as ExhibitionTeam;
    latest = club;
    starts.add(club.startingPitcher.id);
    const arms = new Set([
      club.startingPitcher.id,
      ...(club.available?.relief ?? []).map((arm) => arm.id),
    ]);
    for (const profile of gamePlayers(club))
      people.set(profile.id, {
        profile: profile as LeagueBatter | LeaguePitcher,
        pitcher: arms.has(profile.id),
      });
  }
  if (!latest) return { lineup: [], bench: [], rotation: [], bullpen: [] };
  const lineupIds = new Set(latest.lineup.map((player) => player.id));
  const batters = [...people.values()]
    .filter((person) => !person.pitcher)
    .map((person) => person.profile as LeagueBatter);
  const pitchers = [...people.values()]
    .filter((person) => person.pitcher)
    .map((person) => person.profile as LeaguePitcher);
  return {
    lineup: latest.lineup
      .filter((player) => !people.get(player.id)?.pitcher)
      .map((player) => people.get(player.id)!.profile as LeagueBatter),
    bench: batters.filter((player) => !lineupIds.has(player.id)),
    rotation: pitchers.filter((player) => starts.has(player.id)),
    bullpen: pitchers.filter((player) => !starts.has(player.id)),
  };
}
