import type { DatabaseSync } from 'node:sqlite';
import type { LineupBattingStats } from '#simulation/models/lineup-policy';
import type { TeamBoxScore } from '#models/game-result';

export function strategicBatting(db: DatabaseSync, club: string, season: string) {
  return readStrategicBatting(db, club, season, false);
}
export function historicalStrategicBatting(db: DatabaseSync, club: string, season: string) {
  return readStrategicBatting(db, club, season, true);
}
function readStrategicBatting(
  db: DatabaseSync,
  club: string,
  season: string,
  excludeSeason: boolean,
) {
  const rows = db
    .prepare(
      `SELECT player_id,batting,batting_missing FROM stats_player_totals
    WHERE season_id${excludeSeason ? '<>' : '='}? AND phase='regular'
      AND player_id IN (SELECT id FROM club_roster WHERE team_id=?)`,
    )
    .all(season, club);
  const totals = new Map<string, { values: Record<string, number>; missing: Set<string> }>();
  for (const row of rows) {
    const id = String(row.player_id),
      value = totals.get(id) ?? { values: {}, missing: new Set<string>() };
    for (const [key, count] of Object.entries(
      JSON.parse(String(row.batting)) as Record<string, number>,
    ))
      value.values[key] = (value.values[key] ?? 0) + count;
    for (const [key, count] of Object.entries(
      JSON.parse(String(row.batting_missing)) as Record<string, number>,
    ))
      if (count > 0) value.missing.add(key);
    totals.set(id, value);
  }
  return new Map(
    [...totals].flatMap(([id, { values, missing }]) => {
      if (
        ['pa', 'ab', 'h', 'bb', 'hbp', 'sf', 'tb'].some((key) => missing.has(key)) ||
        !(values.ab > 0)
      )
        return [];
      const denominator = values.ab + values.bb + values.hbp + values.sf;
      if (!(denominator > 0)) return [];
      return [
        [
          id,
          {
            plateAppearances: values.pa,
            onBase: (values.h + values.bb + values.hbp) / denominator,
            slugging: values.tb / values.ab,
          },
        ] as const,
      ];
    }),
  );
}
export function recentStrategyBatting(
  db: DatabaseSync,
  club: string,
  season: string,
): ReadonlyMap<string, LineupBattingStats> {
  const rows = db
    .prepare(
      `SELECT r.box_score AS box,CASE WHEN g.home_team_id=? THEN 'home' ELSE 'away' END AS side
    FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id WHERE r.counts_stats=1 AND
    ((g.home_team_id=? AND g.season_id=?) OR (g.away_team_id=? AND coalesce(g.away_season_id,g.season_id)=?))
    ORDER BY g.slate DESC,g.slot DESC,g.id DESC LIMIT 12`,
    )
    .all(club, club, season, club, season);
  const totals = new Map<
    string,
    { pa: number; ab: number; hits: number; walks: number; hbp: number; sf: number; tb: number }
  >();
  for (const row of rows) {
    const box = (JSON.parse(String(row.box)) as Record<string, TeamBoxScore>)[String(row.side)];
    for (const line of box.batting) {
      const extra = box.details?.batting[line.playerId];
      if (
        !extra ||
        extra.plateAppearances === undefined ||
        extra.totalBases === undefined ||
        extra.hitByPitch === undefined ||
        extra.sacrificeFlies === undefined
      )
        continue;
      const current = totals.get(line.playerId) ?? {
        pa: 0,
        ab: 0,
        hits: 0,
        walks: 0,
        hbp: 0,
        sf: 0,
        tb: 0,
      };
      current.pa += extra.plateAppearances;
      current.ab += line.atBats;
      current.hits += line.hits;
      current.walks += line.walks;
      current.hbp += extra.hitByPitch;
      current.sf += extra.sacrificeFlies;
      current.tb += extra.totalBases;
      totals.set(line.playerId, current);
    }
  }
  return new Map(
    [...totals]
      .filter(([, s]) => s.ab > 0)
      .map(([id, s]) => [
        id,
        {
          plateAppearances: s.pa,
          onBase: (s.hits + s.walks + s.hbp) / (s.ab + s.walks + s.hbp + s.sf),
          slugging: s.tb / s.ab,
        },
      ]),
  );
}
