import type { ParkFactor, ParkProfile } from '#models/park-factors';
import type { DatabaseSync } from 'node:sqlite';
import type { MetricCounts, SummaryPayload } from '../summaries/summary-model.ts';

export const parkFactorPolicy = {
  version: 'park-v1',
  // Forty games of neutral evidence temper early estimates.
  priorGames: 40,
} as const;
export const parkMetrics = [
  'runs',
  'hits',
  'homeRuns',
  'doubles',
  'triples',
  'obp',
  'slg',
] as const;
export type ParkMetric = (typeof parkMetrics)[number];
type Rate = { n: number; d: number };
type Rates = Record<ParkMetric, Rate | null>;
type Team = {
  park: string;
  revision: number;
  team: string;
  games: number;
  offense: Rates;
  defense: Rates;
};

function rates(b: MetricCounts, m: MetricCounts): Rates {
  const sum = (...keys: (keyof MetricCounts)[]) =>
    keys.some((k) => m[k]) ? null : keys.reduce((n, k) => n + (b[k] ?? 0), 0);
  const pa = sum('pa'),
    ab = sum('ab');
  const rate = (n: number | null, d: number | null): Rate | null =>
    n === null || d === null ? null : { n, d };
  return {
    runs: rate(sum('r'), pa),
    hits: rate(sum('h'), pa),
    homeRuns: rate(sum('hr'), pa),
    doubles: rate(sum('doubles'), pa),
    triples: rate(sum('triples'), pa),
    obp: rate(sum('h', 'bb', 'hbp'), sum('ab', 'bb', 'hbp', 'sf')),
    slg: rate(sum('tb'), ab),
  };
}
function sumRates(rows: readonly (Rate | null)[]): Rate | null {
  if (!rows.length || rows.some((r) => !r)) return null;
  return rows.reduce<Rate>((a, r) => ({ n: a.n + r!.n, d: a.d + r!.d }), { n: 0, d: 0 });
}
function rateOf(r: Rate | null) {
  return r && r.d > 0 ? r.n / r.d : null;
}
function key(park: string, revision: number) {
  return JSON.stringify([park, revision]);
}

/** All inputs are bounded season/park/club aggregates, never pitch logs. */
export function parkSeason(db: DatabaseSync, seasonId: string) {
  const teams: Team[] = db
    .prepare(`SELECT * FROM park_team_stats WHERE season_id=?`)
    .all(seasonId)
    .map((r) => {
      const read = (v: unknown) => {
        const s = JSON.parse(String(v)) as SummaryPayload;
        return rates(s.batting, s.battingMissing);
      };
      return {
        park: String(r.park_id),
        revision: Number(r.revision),
        team: String(r.team_id),
        games: Number(r.games),
        offense: read(r.offense),
        defense: read(r.defense),
      };
    });
  const groups = new Map<string, Team[]>();
  for (const t of teams) {
    const k = key(t.park, t.revision);
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const factors = new Map<string, ParkFactor[]>();
  const league = Object.fromEntries(
    parkMetrics.map((m) => [m, sumRates(teams.map((t) => t.offense[m]))]),
  ) as Rates;
  for (const [k, group] of groups) {
    const rest = teams.filter((t) => t.park !== group[0].park);
    const values = parkMetrics.map((metric) => {
      const observed = sumRates(group.map((t) => t.offense[metric]));
      const baseline = sumRates(rest.map((t) => t.offense[metric]));
      const neutral = rateOf(baseline);
      if (!observed || !observed.d || neutral === null || neutral <= 0)
        return { metric, factor: null, opportunities: observed?.d ?? null, provisional: true };
      let expected = 0;
      for (const t of group) {
        const exposure = t.offense[metric];
        const peers = rest.filter((r) => r.team === t.team);
        const offense = rateOf(sumRates(peers.map((r) => r.offense[metric])));
        const defense = rateOf(sumRates(peers.map((r) => r.defense[metric])));
        expected += ((exposure?.d ?? 0) * (offense ?? neutral) * (defense ?? neutral)) / neutral;
      }
      const games = group.reduce((n, t) => n + t.games, 0) / 2;
      const restGames = rest.reduce((n, t) => n + t.games, 0) / 2;
      const prior =
        restGames > 0 ? ((parkFactorPolicy.priorGames * baseline!.d) / restGames) * neutral : 0;
      return {
        metric,
        factor: expected + prior > 0 ? (100 * (observed.n + prior)) / (expected + prior) : null,
        opportunities: observed.d,
        provisional: games < parkFactorPolicy.priorGames,
      };
    });
    factors.set(k, values);
  }
  // Normalize each metric to the league's actual opportunity distribution.
  for (const metric of parkMetrics) {
    let weighted = 0,
      weight = 0;
    for (const values of factors.values()) {
      const v = values.find((v) => v.metric === metric)!;
      if (v.factor != null && v.opportunities != null) {
        weighted += v.factor * v.opportunities;
        weight += v.opportunities;
      }
    }
    if (weighted > 0 && weight > 0)
      for (const values of factors.values()) {
        const v = values.find((v) => v.metric === metric)!;
        if (v.factor != null) v.factor *= (100 * weight) / weighted;
      }
  }
  const incomplete = Boolean(
    db
      .prepare(
        `SELECT 1 FROM scheduled_games g
    JOIN league_game_results r ON r.game_id=g.id LEFT JOIN park_stats_receipts p ON p.game_id=g.id
    WHERE (g.season_id=? OR g.away_season_id=?) AND g.phase='regular' AND r.counts_stats=1
    AND (p.game_id IS NULL OR p.park_id IS NULL) LIMIT 1`,
      )
      .get(seasonId, seasonId),
  );
  return { factors, league, key, incomplete };
}

export function parkProfiles(db: DatabaseSync, parkId: string): ParkProfile[] {
  const seasons = new Map<string, ReturnType<typeof parkSeason>>();
  const scopes = db
    .prepare(
      `SELECT DISTINCT p.season_id,p.revision,s.number,
    coalesce(s.display_name,'Season '||s.number) AS season,l.name AS league
    FROM park_team_stats p JOIN seasons s ON s.id=p.season_id JOIN leagues l ON l.id=s.league_id
    WHERE p.park_id=? ORDER BY s.number DESC,l.id,s.id,p.revision DESC`,
    )
    .all(parkId);
  return scopes.map((r) => {
    const seasonId = String(r.season_id),
      revision = Number(r.revision);
    const profile = seasons.get(seasonId) ?? parkSeason(db, seasonId);
    seasons.set(seasonId, profile);
    const factors = profile.factors.get(key(parkId, revision)) ?? [];
    const games = Number(
      db
        .prepare(
          `SELECT sum(games)/2 AS n FROM park_team_stats
      WHERE season_id=? AND park_id=? AND revision=?`,
        )
        .get(seasonId, parkId, revision)?.n ?? 0,
    );
    return {
      seasonId,
      revision,
      games,
      incomplete: profile.incomplete,
      league: String(r.league),
      season: String(r.season),
      factors,
    };
  });
}

/** Summarize the park across seasons and revisions using each metric's opportunities. */
export function parkHistory(profiles: readonly ParkProfile[]) {
  return parkMetrics.map((metric) => {
    let weighted = 0,
      opportunities = 0;
    for (const profile of profiles) {
      const value = profile.factors.find((f) => f.metric === metric);
      if (value?.factor == null || !value.opportunities) continue;
      weighted += value.factor * value.opportunities;
      opportunities += value.opportunities;
    }
    return {
      metric,
      factor: opportunities ? weighted / opportunities : null,
      opportunities: opportunities || null,
      provisional:
        opportunities < 1 ||
        profiles.some((p) => p.factors.find((f) => f.metric === metric)?.provisional),
    };
  });
}
