import type { DatabaseSync } from 'node:sqlite';
import type { GamePhase } from '#models/league/league';
import type { CareerBatting, CareerPitching, PitcherRecord } from '#models/league/league-stats';
import type { CareerGameCredits } from './career-totals.ts';
import {
  emptySummary,
  mergeSummary,
  type MetricCounts,
  type SummaryPayload,
} from '#server/baseball/statistics/summaries/summary-model';

export interface LegacyCareerSummary {
  seasonId: string;
  phase: GamePhase;
  teamId: string;
  summary: SummaryPayload;
}

export function careerSummaryCredits(
  db: DatabaseSync,
  playerId: string,
  competitionKind: 'ordinary' | 'farm' = 'ordinary',
  legacy: readonly LegacyCareerSummary[] = [],
) {
  const result = new Map<
    string,
    { phase: GamePhase; credits: CareerGameCredits; missingRecord: boolean }
  >();
  const rows = db
    .prepare(
      `SELECT p.season_id,p.team_id,p.phase,p.batting,p.pitching,p.batting_missing,p.pitching_missing
       FROM stats_player_totals p JOIN seasons s ON s.id=p.season_id
       JOIN leagues l ON l.id=s.league_id AND l.competition_kind=?
       WHERE p.player_id=?`,
    )
    .all(competitionKind, playerId);
  const summaries = new Map<string, { phase: GamePhase; summary: SummaryPayload }>();
  for (const row of rows) {
    const phase = String(row.phase) as GamePhase;
    summaries.set(JSON.stringify([row.season_id, phase, row.team_id]), {
      phase,
      summary: {
        batting: JSON.parse(String(row.batting)) as MetricCounts,
        pitching: JSON.parse(String(row.pitching)) as MetricCounts,
        battingMissing: JSON.parse(String(row.batting_missing)) as MetricCounts,
        pitchingMissing: JSON.parse(String(row.pitching_missing)) as MetricCounts,
      },
    });
  }
  for (const { seasonId, phase, teamId, summary } of legacy) {
    const key = JSON.stringify([seasonId, phase, teamId]);
    const entry = summaries.get(key) ?? { phase, summary: emptySummary() };
    mergeSummary(entry.summary, summary);
    summaries.set(key, entry);
  }
  for (const [key, { phase, summary }] of summaries) {
    const { batting: b, pitching: p, battingMissing: bm, pitchingMissing: pm } = summary;
    const count = (m: MetricCounts, k: keyof MetricCounts) => m[k] ?? 0;
    const known = (m: MetricCounts, missing: MetricCounts, k: keyof MetricCounts) =>
      missing[k] ? null : count(m, k);
    const batting: CareerBatting | null = b.g
      ? {
          games: count(b, 'g'),
          leftOnBase: optional(b, bm, 'lob'),
          rispHits: optional(b, bm, 'rispHits'),
          rispAtBats: optional(b, bm, 'rispAb'),
          atBats: count(b, 'ab'),
          runs: count(b, 'r'),
          hits: count(b, 'h'),
          runsBattedIn: count(b, 'rbi'),
          walks: count(b, 'bb'),
          strikeouts: count(b, 'so'),
          homeRuns: count(b, 'hr'),
          doubles: known(b, bm, 'doubles'),
          triples: known(b, bm, 'triples'),
          totalBases: known(b, bm, 'tb'),
          plateAppearances: known(b, bm, 'pa'),
          hitByPitch: known(b, bm, 'hbp'),
          sacrificeFlies: known(b, bm, 'sf'),
          sacrificeBunts: known(b, bm, 'sh'),
          groundedIntoDoublePlay: known(b, bm, 'gidp'),
          pinchHits: b.ph === undefined ? null : known(b, bm, 'ph'),
          stolenBases: known(b, bm, 'sb'),
          caughtStealing: known(b, bm, 'cs'),
          intentionalWalks: known(b, bm, 'ibb'),
        }
      : null;
    const pitching: CareerPitching | null = p.g
      ? {
          appearances: count(p, 'g'),
          gamesFinished: optional(p, pm, 'gf'),
          completeGames: optional(p, pm, 'cg'),
          shutouts: optional(p, pm, 'sho'),
          noHitters: optional(p, pm, 'nh'),
          perfectGames: optional(p, pm, 'pg'),
          starts: count(p, 'gs'),
          outs: count(p, 'outs'),
          hits: count(p, 'h'),
          runs: count(p, 'r'),
          walks: count(p, 'bb'),
          strikeouts: count(p, 'so'),
          pitches: count(p, 'pitches'),
          earnedRuns: known(p, pm, 'er'),
          hitBatters: known(p, pm, 'hbp'),
          homeRunsAllowed: known(p, pm, 'hr'),
          battersFaced: known(p, pm, 'bf'),
          strikes: known(p, pm, 'strikes'),
          groundOuts: known(p, pm, 'go'),
          airOuts: known(p, pm, 'ao'),
          wildPitches: known(p, pm, 'wp'),
          balks: known(p, pm, 'bk'),
          pickoffs: known(p, pm, 'pickoffs'),
        }
      : null;
    const missingRecord = (pm.w ?? 0) > 0;
    const pitchingRecord: PitcherRecord | undefined =
      pitching && (p.g ?? 0) > (pm.w ?? 0)
        ? {
            wins: count(p, 'w'),
            losses: count(p, 'l'),
            saves: count(p, 'sv'),
            holds: count(p, 'hld'),
          }
        : undefined;
    result.set(key, {
      phase,
      credits: { batting, pitching, ...(pitchingRecord && { pitchingRecord }) },
      missingRecord,
    });
  }
  return result;
}

function optional(counts: MetricCounts, missing: MetricCounts, key: keyof MetricCounts) {
  return missing[key] ? null : (counts[key] ?? null);
}
