import type { DatabaseSync } from 'node:sqlite';
import type { TeamBoxScore } from '#models/game-result';
import type { PerformanceSample } from '#simulation/differentiation/review';

type Totals = Record<string, { opportunities: number; production: number }>;

/** Center each role on its own reference before pooling the club's observations. */
export function teamPerformanceSample(
  samples: Readonly<Record<string, PerformanceSample>>,
): PerformanceSample | undefined {
  const total = Object.values(samples).reduce(
    (sum, sample) => ({
      opportunities: sum.opportunities + sample.opportunities,
      production: sum.production + (sample.production - sample.expected) * sample.opportunities,
    }),
    { opportunities: 0, production: 0 },
  );
  if (total.opportunities === 0) return undefined;
  return {
    opportunities: total.opportunities,
    production: total.production / total.opportunities,
    expected: 0,
  };
}

export function recentPerformanceSamples(
  db: DatabaseSync,
  clubId: string,
  seasonId: string,
): Readonly<Record<string, PerformanceSample>> {
  const rows = db
    .prepare(
      `SELECT r.box_score AS box,CASE WHEN g.home_team_id=? THEN 'home' ELSE 'away' END AS side
    FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
    WHERE r.counts_stats=1 AND ((g.home_team_id=? AND g.season_id=?) OR (g.away_team_id=? AND coalesce(g.away_season_id,g.season_id)=?))
    ORDER BY g.slate DESC,g.slot DESC LIMIT 12`,
    )
    .all(clubId, clubId, seasonId, clubId, seasonId);
  const boxes = rows.flatMap((row) => {
    const box = (JSON.parse(String(row.box)) as Record<string, TeamBoxScore>)[String(row.side)];
    return box?.batting ? [box] : [];
  });
  return performanceSamples(boxes, leagueReference(db, seasonId));
}

/** Keep the two roles separate so empty batting lines cannot suppress a pitcher's observations. */
export function performanceSamples(
  boxes: readonly TeamBoxScore[],
  reference = { batter: 0.32, pitcher: 0.68 },
): Readonly<Record<string, PerformanceSample>> {
  const { batting, pitching } = collectPerformance(boxes);
  const ids = new Set([...Object.keys(batting), ...Object.keys(pitching)]);
  return Object.fromEntries(
    [...ids].map((id) => {
      const pitch = pitching[id];
      const bat = batting[id];
      const usePitch = pitch && (!bat || pitch.opportunities > bat.opportunities);
      const total = usePitch ? pitch : bat;
      const role = usePitch ? 'pitcher' : 'batter';
      return [
        id,
        {
          role,
          opportunities: total.opportunities,
          production: total.production / Math.max(1, total.opportunities),
          expected: reference[role],
        },
      ];
    }),
  );
}

function collectPerformance(boxes: readonly TeamBoxScore[]) {
  const batting: Totals = {};
  const pitching: Totals = {};
  for (const box of boxes) {
    for (const line of box.batting) {
      const total = (batting[line.playerId] ??= { opportunities: 0, production: 0 });
      const details = box.details?.batting[line.playerId];
      total.opportunities +=
        line.atBats + line.walks + (details?.hitByPitch ?? 0) + (details?.sacrificeFlies ?? 0);
      total.production += line.hits + line.walks + (details?.hitByPitch ?? 0);
    }
    for (const line of box.pitchingAppearances ?? []) {
      const total = (pitching[line.playerId] ??= { opportunities: 0, production: 0 });
      total.opportunities += line.outs + line.hits + line.walks;
      total.production += line.outs;
    }
  }
  return { batting, pitching };
}

function leagueReference(db: DatabaseSync, seasonId: string) {
  const leagueId = db.prepare('SELECT league_id FROM seasons WHERE id=?').get(seasonId)?.league_id;
  if (typeof leagueId !== 'string') return { batter: 0.32, pitcher: 0.68 };
  const rows = db
    .prepare(
      `SELECT CASE WHEN hs.league_id=? THEN r.box_score -> '$.home' END AS homeBox,
    CASE WHEN aws.league_id=? THEN r.box_score -> '$.away' END AS awayBox
    FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
    JOIN seasons hs ON hs.id=g.season_id JOIN seasons aws ON aws.id=coalesce(g.away_season_id,g.season_id)
    WHERE r.counts_stats=1 AND (hs.league_id=? OR aws.league_id=?) ORDER BY r.completed_at DESC,g.id DESC LIMIT 24`,
    )
    .all(leagueId, leagueId, leagueId, leagueId);
  const boxes = rows.flatMap((row) =>
    [row.homeBox, row.awayBox]
      .filter((box) => typeof box === 'string')
      .map((box) => JSON.parse(String(box)) as TeamBoxScore),
  );
  const totals = collectPerformance(boxes);
  return {
    batter: referenceRate(totals.batting, 0.32),
    pitcher: referenceRate(totals.pitching, 0.68),
  };
}

function referenceRate(totals: Totals, baseline: number) {
  const summed = Object.values(totals).reduce(
    (all, value) => ({
      opportunities: all.opportunities + value.opportunities,
      production: all.production + value.production,
    }),
    { opportunities: 200, production: 200 * baseline },
  );
  return summed.production / summed.opportunities;
}
