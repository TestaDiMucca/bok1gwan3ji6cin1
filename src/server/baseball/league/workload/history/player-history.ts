import type { DatabaseSync } from 'node:sqlite';
import type { LineupPlayer } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';

export interface PlayerWorkloadGame {
  readonly id: string;
  readonly at: number | null;
  readonly position?: LineupPlayer['position'];
  readonly catcherOuts?: number;
  readonly pitches: number;
  readonly started: boolean;
}
interface Carry {
  readonly club_id: string | null;
  readonly after_completed: number;
  readonly history: string;
}
interface WorkloadCard {
  readonly lineup: readonly LineupPlayer[];
  readonly startingPitcher: { readonly id: string };
}
const maximumGames = 16;

/** A new ordinary season starts rested; only current assignments receive this boundary. */
export function resetClubSeasonWorkload(db: DatabaseSync, clubId: string) {
  db.prepare(
    `INSERT INTO player_workload_carry(player_id,club_id,after_completed,history)
    SELECT id,team_id,?,'[]' FROM club_roster WHERE team_id=? AND retired=0
    ON CONFLICT(player_id) DO UPDATE SET club_id=excluded.club_id,
      after_completed=excluded.after_completed,history=excluded.history`,
  ).run(completedClubGames(db, clubId), clubId);
}

/** Capture before ending membership. Unsigned time does not consume club-game rest. */
export function rebasePlayerWorkload(
  db: DatabaseSync,
  playerId: string,
  nextClubId: string | null,
) {
  const member = db
    .prepare(`SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL`)
    .get(playerId);
  const previous = readCarry(db, playerId);
  const observed = member
    ? playerWorkloadHistory(db, playerId, String(member.team_id))
    : previous
      ? (JSON.parse(previous.history) as PlayerWorkloadGame[])
      : [];
  // League calendar modes can use unrelated dates. Carried outings keep their club-game age.
  const history = observed.map((game) => ({ ...game, at: null }));
  db.prepare(
    `INSERT INTO player_workload_carry(player_id,club_id,after_completed,history) VALUES(?,?,?,?)
    ON CONFLICT(player_id) DO UPDATE SET club_id=excluded.club_id,after_completed=excluded.after_completed,history=excluded.history`,
  ).run(
    playerId,
    nextClubId,
    nextClubId ? completedClubGames(db, nextClubId) : 0,
    JSON.stringify(history),
  );
}

/** Current receiving-club games age the carried prefix without wall-clock comparisons. */
export function playerWorkloadHistory(
  db: DatabaseSync,
  playerId: string,
  clubId: string,
  seasonId?: string,
): readonly PlayerWorkloadGame[] {
  const carry = readCarry(db, playerId);
  if (!carry || carry.club_id !== clubId)
    return readGames(db, playerId, clubId, maximumGames, seasonId);
  const since = Math.max(0, completedClubGames(db, clubId) - carry.after_completed);
  const current = readGames(db, playerId, clubId, Math.min(maximumGames, since));
  const previous = JSON.parse(carry.history) as PlayerWorkloadGame[];
  return [...current, ...previous].slice(0, maximumGames);
}

export function clubPlayerHistories(db: DatabaseSync, clubId: string, seasonId?: string) {
  if (
    !db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='player_workload_carry'")
      .get()
  )
    return new Map<string, readonly PlayerWorkloadGame[]>();
  const rows = db
    .prepare(
      'SELECT p.id FROM club_roster p JOIN player_workload_carry c ON c.player_id=p.id WHERE p.team_id=? AND p.retired=0 AND c.club_id=?',
    )
    .all(clubId, clubId);
  return new Map(
    rows.map(({ id }) => [String(id), playerWorkloadHistory(db, String(id), clubId, seasonId)]),
  );
}

function completedClubGames(db: DatabaseSync, clubId: string) {
  return Number(
    db
      .prepare(
        `SELECT count(*) AS n FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
    WHERE r.counts_stats=1 AND (g.home_team_id=? OR g.away_team_id=?)`,
      )
      .get(clubId, clubId)!.n,
  );
}

function readCarry(db: DatabaseSync, playerId: string): Carry | undefined {
  if (
    !db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='player_workload_carry'")
      .get()
  )
    return undefined;
  return db
    .prepare('SELECT club_id,after_completed,history FROM player_workload_carry WHERE player_id=?')
    .get(playerId) as unknown as Carry | undefined;
}

/** Unsigned players retain their last workload when their membership ends. */
export function unsignedPlayerWorkload(
  db: DatabaseSync,
  playerId: string,
): readonly PlayerWorkloadGame[] {
  const carry = readCarry(db, playerId);
  return carry ? (JSON.parse(carry.history) as PlayerWorkloadGame[]) : [];
}

function readGames(
  db: DatabaseSync,
  playerId: string,
  clubId: string,
  limit: number,
  seasonId?: string,
): PlayerWorkloadGame[] {
  if (!limit) return [];
  const rows = db
    .prepare(
      `SELECT g.id,g.scheduled_at AS at,r.box_score,run.inputs,
    CASE WHEN g.home_team_id=$club THEN 'home' ELSE 'away' END AS side
    FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id JOIN league_game_runs run ON run.game_id=g.id
    WHERE r.counts_stats=1 AND ((g.home_team_id=$club AND ($season IS NULL OR g.season_id=$season)) OR
      (g.away_team_id=$club AND ($season IS NULL OR coalesce(g.away_season_id,g.season_id)=$season)))
    ORDER BY r.completed_at DESC,g.slate DESC,g.slot DESC,g.id DESC LIMIT $limit`,
    )
    .all({ $club: clubId, $season: seasonId ?? null, $limit: limit });
  return rows.map((row) => {
    const box = JSON.parse(String(row.box_score))[String(row.side)] as TeamBoxScore;
    const club = JSON.parse(String(row.inputs)).fixture?.[String(row.side)] as
      WorkloadCard | undefined;
    return {
      id: String(row.id),
      at: row.at == null ? null : Number(row.at),
      ...recordedUsage(box, club, playerId),
    };
  });
}

function recordedUsage(
  box: TeamBoxScore | undefined,
  club: WorkloadCard | undefined,
  playerId: string,
) {
  if (!box)
    return {
      pitches: 0,
      started: false,
    };
  const pitcher = box.pitchingAppearances?.find((line) => line.playerId === playerId);
  const legacy = legacyStarter(box, club, playerId);
  return {
    position: club?.lineup?.find((player) => player.id === playerId)?.position,
    ...recordedCatching(box, playerId),
    pitches: pitcher?.pitches ?? (legacy ? (box.pitching?.pitches ?? 0) : 0),
    started: pitcher?.started ?? legacy,
  };
}

function legacyStarter(box: TeamBoxScore, club: WorkloadCard | undefined, playerId: string) {
  return !box.pitchingAppearances && club?.startingPitcher?.id === playerId;
}

function recordedCatching(box: TeamBoxScore, playerId: string) {
  return box.fielding
    ? {
        catcherOuts: box.fielding
          .filter((line) => line.playerId === playerId && line.position === 'C')
          .reduce((sum, line) => sum + line.outs, 0),
      }
    : {};
}
