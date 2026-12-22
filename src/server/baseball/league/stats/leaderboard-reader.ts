import { publicSeasonValues } from '#server/baseball/statistics/public/public-values';
import type { DatabaseSync } from 'node:sqlite';
import type { Player, Position } from '#models/exhibition';
import type { LeagueLeadersResponse } from '#models/league/league-stats';
import { neutralUniform } from '#data/portraits/catalog';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { rosterSeasonSummaries } from './roster-summary.ts';
import { emptyBatting, emptyPitching } from './stats-repository.ts';

export function createLeaderboardReader(database: DatabaseSync) {
  const progress = database.prepare('SELECT revision,ready FROM stats_progress WHERE singleton=1');
  const rosterRevision = database.prepare(`SELECT s.seed, s.published_at AS publishedAt,
    (SELECT coalesce(sum(t.revision),0) FROM season_clubs sc JOIN teams t ON t.id=sc.team_id
      WHERE sc.season_id=s.id) AS roster FROM seasons s WHERE s.id=?`);
  const cache = new Map<string, { key: string; value: LeagueLeadersResponse }>();

  return (seasonId: string): LeagueLeadersResponse => {
    // Read the revision and summaries from the same snapshot as the game writer.
    database.exec('BEGIN');
    try {
      const state = progress.get()!;
      if (!state.ready) return { ready: false, players: [] };
      const key = JSON.stringify([state.revision, rosterRevision.get(seasonId)]);
      const previous = cache.get(seasonId);
      if (previous?.key === key) return previous.value;
      const value = { ready: true, players: readSummarizedPlayers(database, seasonId) };
      if (!previous && cache.size >= 8) cache.delete(cache.keys().next().value!);
      cache.set(seasonId, { key, value });
      return value;
    } finally {
      database.exec('ROLLBACK');
    }
  };
}

function readSummarizedPlayers(db: DatabaseSync, seasonId: string) {
  const totals = rosterSeasonSummaries(db, seasonId);
  const publicValues = publicSeasonValues(db, seasonId);
  // A traded player may have several credited clubs. Prefer the latest credited membership.
  // Replace migration-era neutral snapshots with the team's current logo and colors.
  const rows = db
    .prepare(
      `WITH clubs AS (
    SELECT DISTINCT player_id,team_id,1 AS credited FROM stats_player_totals WHERE season_id=? AND phase='regular'
    UNION ALL
    SELECT r.id,r.team_id,0 FROM club_roster r JOIN season_clubs sc ON sc.team_id=r.team_id
    JOIN seasons s ON s.id=sc.season_id WHERE s.id=?
      AND s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id)
      AND NOT EXISTS(SELECT 1 FROM season_playoffs p WHERE p.season_id=s.id AND p.champion_team_id IS NOT NULL)
  ), ranked AS (
    SELECT c.*,row_number() OVER (PARTITION BY c.player_id ORDER BY c.credited DESC,(
      SELECT max(m.id) FROM player_memberships m WHERE m.player_id=c.player_id AND m.team_id=c.team_id
    ) DESC,c.team_id) AS rank FROM clubs c
  )
  SELECT p.id,p.player,p.role,t.id AS team_id,t.name,t.location,t.abbreviation,
    CASE WHEN b.logo_id IS NULL THEN t.logo_id ELSE b.logo_id END AS logoId,
    CASE WHEN b.team_id IS NULL OR (b.logo_id IS NULL AND b.primary_color=? AND b.secondary_color=?)
      THEN t.primary_color ELSE b.primary_color END AS primaryColor,
    CASE WHEN b.team_id IS NULL OR (b.logo_id IS NULL AND b.primary_color=? AND b.secondary_color=?)
      THEN t.secondary_color ELSE b.secondary_color END AS secondaryColor
  FROM ranked c JOIN players p ON p.id=c.player_id AND p.public_known=1
  JOIN teams t ON t.id=c.team_id
  LEFT JOIN season_club_branding b ON b.season_id=? AND b.team_id=t.id
  WHERE c.rank=1 ORDER BY p.id`,
    )
    .all(
      seasonId,
      seasonId,
      neutralUniform.primary,
      neutralUniform.secondary,
      neutralUniform.primary,
      neutralUniform.secondary,
      seasonId,
    );
  return rows.map((row) => {
    const player = displayPlayerName(
      JSON.parse(String(row.player)) as Player & { position?: Position },
    );
    const lines = totals.get(String(row.id));
    return {
      id: String(row.id),
      name: player.name,
      firstName: player.firstName,
      lastName: player.lastName,
      nickname: player.nickname,
      position:
        row.role === 'batter' ? player.position : lines?.batting ? ('P' as const) : undefined,
      team: {
        id: String(row.team_id),
        name: String(row.name),
        location: String(row.location),
        abbreviation: String(row.abbreviation),
        logoId: row.logoId as string | null,
        primaryColor: row.primaryColor as string | undefined,
        secondaryColor: row.secondaryColor as string | undefined,
      },
      opsPlus: publicValues.get(String(row.id))?.value.opsPlus ?? null,
      opsPlusProvisional: publicValues.get(String(row.id))?.value.provisional,
      batting: lines?.batting ?? (row.role === 'batter' ? emptyBatting : null),
      pitching: lines?.pitching ?? (row.role === 'pitcher' ? emptyPitching : null),
    };
  });
}
