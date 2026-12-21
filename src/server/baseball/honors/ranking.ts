import { careerTotals } from '#server/baseball/league/stats/career/career-totals';
import { evaluateScouting } from '#server/baseball/league/scouting/valuation';
import { scoutingValuation } from '#data/scouting/valuation';
import type { HonorContribution } from './evidence.ts';
import type { LeagueClass } from '#models/league/classification';

export const honorPolicy = {
  version: 'world-honors-v1',
  // Exposure targets reduce the effect of small samples on cross-league comparisons.
  targets: { batting: 100, pitching: 90, fielding: 540 },
  tier: { sun: 1, earth: 0.85, moon: 0.7 } satisfies Record<LeagueClass, number>,
} as const;
export const honorCategories = ['mvp', 'batting', 'pitching', 'fielding'] as const;
export type HonorCategory = (typeof honorCategories)[number];
type Component = 'total' | 'batting' | 'pitching' | 'fielding';
interface Entry {
  playerId: string;
  score: number;
  weight: number;
  leagueId: string;
  ecosystem: string;
  games: string[];
}
export interface HonorRank {
  playerId: string;
  score: number;
  weight: number;
  leagues: Entry[];
}

export function rankWorldHonors(
  games: readonly { id: string; contributions: HonorContribution[] }[],
) {
  const leagues = new Map<string, LeagueEvidence>();
  for (const game of games)
    for (const c of game.contributions) {
      const ecosystem = c.ecosystem === 'default' ? 'men' : c.ecosystem;
      const key = JSON.stringify([c.leagueId, ecosystem]);
      const league = leagues.get(key) ?? { leagueId: c.leagueId, ecosystem, players: new Map() };
      const player = league.players.get(c.playerId) ?? {
        totals: careerTotals(),
        games: new Set<string>(),
        tiers: new Map(),
      };
      player.totals.add(c.credits);
      const tier = player.tiers.get(c.tier) ?? careerTotals();
      tier.add(c.credits);
      player.tiers.set(c.tier, tier);
      player.games.add(game.id);
      league.players.set(c.playerId, player);
      leagues.set(key, league);
    }
  const scores = new Map<HonorCategory, Entry[]>(honorCategories.map((k) => [k, []]));
  for (const league of leagues.values()) scoreLeague(league.leagueId, league, scores);
  const ranks: Record<string, Partial<Record<HonorCategory, HonorRank[]>>> = {};
  for (const category of honorCategories) {
    const entries = scores.get(category)!;
    for (const scope of ['overall', ...new Set(entries.map((e) => 'ecosystem:' + e.ecosystem))]) {
      const grouped = new Map<string, Entry[]>();
      for (const entry of entries)
        if (scope === 'overall' || scope === 'ecosystem:' + entry.ecosystem)
          grouped.set(entry.playerId, [...(grouped.get(entry.playerId) ?? []), entry]);
      const ranked = [...grouped]
        .map(([playerId, leagues]) => {
          const weight = leagues.reduce((n, e) => n + e.weight, 0);
          return {
            playerId,
            weight,
            score: leagues.reduce((n, e) => n + e.score * e.weight, 0) / weight,
            leagues,
          };
        })
        .sort(
          (a, b) =>
            Math.round(b.score * scoutingValuation.tiePrecision) -
              Math.round(a.score * scoutingValuation.tiePrecision) ||
            a.playerId.localeCompare(b.playerId),
        );
      (ranks[scope] ??= {})[category] = ranked;
    }
  }
  return ranks;
}

function categoryExposure(totals: ReturnType<ReturnType<typeof careerTotals>['read']>) {
  return {
    batting: totals.batting?.plateAppearances ?? 0,
    pitching: totals.pitching?.outs ?? 0,
    fielding: totals.fielding.reduce((n, f) => n + f.outs, 0),
  };
}

interface LeagueEvidence {
  leagueId: string;
  ecosystem: string;
  players: Map<
    string,
    {
      totals: ReturnType<typeof careerTotals>;
      games: Set<string>;
      tiers: Map<LeagueClass, ReturnType<typeof careerTotals>>;
    }
  >;
}
function scoreLeague(
  leagueId: string,
  league: LeagueEvidence,
  scores: Map<HonorCategory, Entry[]>,
) {
  const inputs = [...league.players].map(([playerId, p]) => ({
    playerId,
    totals: p.totals.read(),
  }));
  for (const evaluation of evaluateScouting(inputs)) {
    const player = league.players.get(evaluation.playerId)!;
    const totals = player.totals.read();
    const exposure = categoryExposure(totals);
    for (const category of honorCategories) {
      const component: Component = category === 'mvp' ? 'total' : category;
      const report = evaluation.public[component];
      if (report.status !== 'ready' || report.percentile === undefined) continue;
      const ratio = (k: keyof typeof exposure) => Math.min(1, exposure[k] / honorPolicy.targets[k]);
      const qualified = (['batting', 'pitching', 'fielding'] as const).filter(
        (k) => evaluation.public[k].status === 'ready',
      );
      const mvpRole = [...qualified].sort(
        (a, b) => ratio(b) - ratio(a) || exposure[b] - exposure[a],
      )[0];
      const role = category === 'mvp' ? mvpRole : category;
      if (!role) continue;
      const adjustment = ratio(role);
      const weight = category === 'mvp' ? adjustment : exposure[role];
      if (!(weight > 0)) continue;
      const tierWeight =
        [...player.tiers].reduce(
          (sum, [tier, counts]) =>
            sum + categoryExposure(counts.read())[role] * honorPolicy.tier[tier],
          0,
        ) / exposure[role];
      scores.get(category)!.push({
        playerId: evaluation.playerId,
        leagueId,
        ecosystem: league.ecosystem,
        score: 50 + (report.percentile - 50) * adjustment * tierWeight,
        weight,
        games: [...player.games].sort(),
      });
    }
  }
}
