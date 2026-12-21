import type { DatabaseSync } from 'node:sqlite';
import { displayPlayerName } from '#server/baseball/players/display-name';
import type { Player } from '#models/exhibition';
import type { HomeStreakLeader, HomeStreakLeaders } from '#models/home';
import { playerDisplayName } from '#helpers/player-display-name';

export function readHomeStreakLeaders(db: DatabaseSync): HomeStreakLeaders {
  const ready = Boolean(
    db.prepare('SELECT ready FROM stats_hitting_backfill WHERE singleton=1').get()?.ready &&
    db.prepare('SELECT ready FROM stats_extra_streak_backfill WHERE singleton=1').get()?.ready,
  );
  if (!ready) return { ready, hitting: [], scorelessPitching: [] };
  return {
    ready,
    hitting: readLeaders(db, 'hitting'),
    scorelessPitching: readLeaders(db, 'scoreless'),
  };
}

function readLeaders(db: DatabaseSync, metric: 'hitting' | 'scoreless'): HomeStreakLeader[] {
  const rows = db
    .prepare(
      `WITH current_seasons AS (
        SELECT s.id,s.league_id FROM seasons s JOIN leagues l ON l.id=s.league_id
        WHERE l.archived=0 AND l.competition_kind='ordinary' AND s.schedule_published=1
          AND s.number=(SELECT max(current.number) FROM seasons current WHERE current.league_id=s.league_id)
      ), streaks AS (
        SELECT league_id,player_id,games AS value FROM stats_current_hitting
        WHERE ?='hitting' AND phase='regular' AND games>0
        UNION ALL
        SELECT league_id,player_id,value FROM stats_current_extra_streaks
        WHERE ?='scoreless' AND phase='regular' AND metric='scoreless' AND value>0
      ), eligible AS (
        SELECT p.id,p.player,t.id AS teamId,t.name AS teamName,l.id AS leagueId,l.name AS leagueName,
          c.value,row_number() OVER (PARTITION BY c.player_id ORDER BY c.value DESC,l.id) AS playerRank
        FROM streaks c JOIN current_seasons s ON s.league_id=c.league_id
        JOIN season_clubs sc ON sc.season_id=s.id
        JOIN player_memberships m ON m.player_id=c.player_id AND m.team_id=sc.team_id AND m.ended_at IS NULL
        JOIN players p ON p.id=c.player_id AND p.public_known=1
        JOIN teams t ON t.id=sc.team_id JOIN divisions d ON d.id=t.division_id
        JOIN leagues l ON l.id=d.league_id AND l.id=s.league_id
      ), leaders AS (
        SELECT *,row_number() OVER (ORDER BY value DESC,id) AS rank FROM eligible WHERE playerRank=1
      )
      SELECT id,player,teamId,teamName,leagueId,leagueName,value FROM leaders WHERE rank<=5 ORDER BY rank`,
    )
    .all(metric, metric);
  return rows.map((row) => ({
    playerId: String(row.id),
    playerName: playerDisplayName(displayPlayerName(JSON.parse(String(row.player)) as Player)),
    teamId: String(row.teamId),
    teamName: String(row.teamName),
    leagueId: String(row.leagueId),
    leagueName: String(row.leagueName),
    value: Number(row.value),
  }));
}
