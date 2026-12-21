import type { DatabaseSync } from 'node:sqlite';
import type { SeasonBatting, SeasonPitching } from '#models/league/league-stats';
import {
  emptySummary,
  mergeSummary,
  type SummaryPayload,
} from '#server/baseball/statistics/summaries/summary-model';

/** Combine the player's credited clubs for the season, including transfers. */
export function rosterSeasonSummaries(
  db: DatabaseSync,
  seasonId: string,
  playerIds?: readonly string[],
): Map<string, { batting?: SeasonBatting; pitching?: SeasonPitching }> {
  const rows = db
    .prepare(
      `SELECT player_id,batting,pitching,batting_missing,pitching_missing FROM stats_player_totals
       WHERE season_id=? AND phase='regular' ${playerIds ? 'AND player_id IN (SELECT value FROM json_each(?))' : ''}`,
    )
    .all(seasonId, ...(playerIds ? [JSON.stringify(playerIds)] : []));
  const totals = new Map<string, SummaryPayload>();
  for (const row of rows) {
    const id = String(row.player_id);
    const value = totals.get(id) ?? emptySummary();
    mergeSummary(value, {
      batting: JSON.parse(String(row.batting)),
      pitching: JSON.parse(String(row.pitching)),
      battingMissing: JSON.parse(String(row.batting_missing)),
      pitchingMissing: JSON.parse(String(row.pitching_missing)),
    });
    totals.set(id, value);
  }
  return new Map([...totals].map(([id, data]) => [id, summarySeasonLines(data)]));
}

export function summarySeasonLines(data: SummaryPayload) {
  const b = data.batting,
    p = data.pitching;
  const count = (values: typeof b, key: keyof typeof b) => values[key] ?? 0;
  const known = (values: typeof b, missing: typeof b, key: keyof typeof b) =>
    missing[key] ? null : (values[key] ?? 0);
  const batting: SeasonBatting | undefined = b.g
    ? {
        games: count(b, 'g'),
        atBats: count(b, 'ab'),
        runs: count(b, 'r'),
        hits: count(b, 'h'),
        runsBattedIn: count(b, 'rbi'),
        walks: count(b, 'bb'),
        strikeouts: count(b, 'so'),
        homeRuns: count(b, 'hr'),
        totalBases: known(b, data.battingMissing, 'tb'),
        plateAppearances: known(b, data.battingMissing, 'pa'),
        hitByPitch: known(b, data.battingMissing, 'hbp'),
        sacrificeFlies: known(b, data.battingMissing, 'sf'),
        sacrificeBunts: known(b, data.battingMissing, 'sh'),
        groundedIntoDoublePlay: known(b, data.battingMissing, 'gidp'),
        pinchHits: b.ph === undefined ? null : known(b, data.battingMissing, 'ph'),
        stolenBases: known(b, data.battingMissing, 'sb'),
        caughtStealing: known(b, data.battingMissing, 'cs'),
        intentionalWalks: known(b, data.battingMissing, 'ibb'),
      }
    : undefined;
  const pitching: SeasonPitching | undefined = p.g
    ? {
        appearances: count(p, 'g'),
        starts: count(p, 'gs'),
        outs: count(p, 'outs'),
        hits: count(p, 'h'),
        runs: count(p, 'r'),
        walks: count(p, 'bb'),
        strikeouts: count(p, 'so'),
        pitches: count(p, 'pitches'),
        earnedRuns: known(p, data.pitchingMissing, 'er'),
        hitBatters: known(p, data.pitchingMissing, 'hbp'),
        wildPitches: known(p, data.pitchingMissing, 'wp'),
        balks: known(p, data.pitchingMissing, 'bk'),
        pickoffs: known(p, data.pitchingMissing, 'pickoffs'),
      }
    : undefined;
  return { batting, pitching };
}

export function storedSummary(row: Record<string, unknown>): SummaryPayload {
  return {
    batting: JSON.parse(String(row.batting)),
    pitching: JSON.parse(String(row.pitching)),
    battingMissing: JSON.parse(String(row.batting_missing)),
    pitchingMissing: JSON.parse(String(row.pitching_missing)),
  };
}
