import type { DatabaseSync } from 'node:sqlite';
import type { FarmPeriodSummary } from '#models/farms';
import type { LeagueClass } from '#models/league/classification';
import { performanceAverages, recordedPlayerPerformance } from './performance.ts';
import type { RecordedPerformance } from './performance.ts';

export const privateFarmEvidenceLimit = 256;

export interface PrivateFarmPerformance {
  readonly role: 'batter' | 'pitcher';
  readonly classification: LeagueClass;
  readonly year: number;
  readonly sample: number;
  readonly valueAboveAverage: number | null;
}

/** Private farm summaries contain totals only; they expose no opponent or game identifiers. */
export function readFarmPlayerPeriods(db: DatabaseSync, playerId: string): FarmPeriodSummary[] {
  if (!db.prepare('SELECT 1 FROM players WHERE id=? AND public_known=1').get(playerId)) return [];
  return readFarmPeriods(db, [playerId]).get(playerId) ?? [];
}

/** Server decision code may read compact summaries for a bounded, preselected shortlist. */
export function readPrivateFarmExperience(
  db: DatabaseSync,
  playerIds: readonly string[],
  destination: 'sun' | 'earth' | 'moon',
  cutoffYear: number,
): ReadonlyMap<string, boolean> {
  if (
    playerIds.length > privateFarmEvidenceLimit ||
    new Set(playerIds).size !== playerIds.length ||
    !Number.isSafeInteger(cutoffYear)
  )
    throw new Error('Invalid private farm evidence request.');
  const rank = { sun: 0, earth: 1, moon: 2 } as const;
  const ids = playerIds.filter((id) => typeof id === 'string' && id.length > 0);
  const periods = readFarmPeriods(db, ids, cutoffYear);
  return new Map(
    ids.map((id) => [
      id,
      (periods.get(id) ?? []).some(
        ({ classification, games }) => rank[classification] > rank[destination] && games > 0,
      ),
    ]),
  );
}

/** Private market evidence is limited to a preselected candidate set and freezes one farm period. */
export function readPrivateFarmPerformance(
  db: DatabaseSync,
  playerIds: readonly string[],
  cutoffYear: number,
): ReadonlyMap<string, PrivateFarmPerformance | null> {
  if (
    playerIds.length > privateFarmEvidenceLimit ||
    new Set(playerIds).size !== playerIds.length ||
    !Number.isSafeInteger(cutoffYear)
  )
    throw new Error('Invalid private farm evidence request.');
  const ids = playerIds.filter((id) => typeof id === 'string' && id.length > 0);
  const result = new Map<string, PrivateFarmPerformance | null>(ids.map((id) => [id, null]));
  if (!ids.length) return result;

  const periods = db
    .prepare(
      `SELECT p.player_id AS playerId,s.id AS seasonId,s.number AS year,l.classification AS classification
       FROM stats_player_totals p JOIN seasons s ON s.id=p.season_id
       JOIN leagues l ON l.id=s.league_id
       WHERE p.player_id IN(SELECT value FROM json_each(?)) AND p.phase='regular'
         AND l.competition_kind='farm' AND s.number<=?
       GROUP BY p.player_id,s.id ORDER BY p.player_id,s.number DESC,s.id DESC`,
    )
    .all(JSON.stringify(ids), cutoffYear)
    .reduce((latest, row) => {
      const id = String(row.playerId);
      if (!latest.has(id))
        latest.set(id, {
          seasonId: String(row.seasonId),
          classification: String(row.classification) as LeagueClass,
          year: Number(row.year),
        });
      return latest;
    }, new Map<string, { seasonId: string; classification: LeagueClass; year: number }>());
  const seasonIds = [...new Set([...periods.values()].map(({ seasonId }) => seasonId))];
  if (!seasonIds.length) return result;

  const bySeason = db
    .prepare(
      `SELECT season_id AS seasonId,player_id AS playerId,batting,pitching,
         batting_missing AS battingMissing,pitching_missing AS pitchingMissing
       FROM stats_player_totals WHERE phase='regular'
         AND season_id IN(SELECT value FROM json_each(?)) ORDER BY season_id,player_id,team_id`,
    )
    .all(JSON.stringify(seasonIds))
    .reduce((seasons, row) => {
      const seasonId = String(row.seasonId);
      const players = seasons.get(seasonId) ?? new Map<string, RecordedPerformance>();
      const playerId = String(row.playerId);
      const totals = players.get(playerId) ?? {
        batting: {},
        pitching: {},
        battingMissing: {},
        pitchingMissing: {},
      };
      addTotals(totals.batting, JSON.parse(String(row.batting)) as Record<string, number>);
      addTotals(totals.pitching, JSON.parse(String(row.pitching)) as Record<string, number>);
      addTotals(
        totals.battingMissing,
        JSON.parse(String(row.battingMissing)) as Record<string, number>,
      );
      addTotals(
        totals.pitchingMissing,
        JSON.parse(String(row.pitchingMissing)) as Record<string, number>,
      );
      players.set(playerId, totals);
      seasons.set(seasonId, players);
      return seasons;
    }, new Map<string, Map<string, RecordedPerformance>>());
  const roles = new Map(
    db
      .prepare('SELECT id,role FROM players WHERE id IN(SELECT value FROM json_each(?))')
      .all(JSON.stringify(ids))
      .map((row) => [String(row.id), String(row.role) as PrivateFarmPerformance['role']]),
  );
  const averages = new Map(
    [...bySeason].map(([seasonId, players]) => [
      seasonId,
      performanceAverages([...players.values()]),
    ]),
  );

  for (const id of ids) {
    const period = periods.get(id);
    const role = roles.get(id);
    const players = period ? bySeason.get(period.seasonId) : undefined;
    const performance = players?.get(id);
    if (!period || !role || !players || !performance) continue;
    const resultForRole = recordedPlayerPerformance(
      role,
      performance,
      averages.get(period.seasonId)!,
    );
    result.set(id, { ...period, role, ...resultForRole });
  }
  return result;
}

function readFarmPeriods(
  db: DatabaseSync,
  playerIds: readonly string[],
  cutoffYear?: number,
): Map<string, FarmPeriodSummary[]> {
  const result = new Map(playerIds.map((id) => [id, [] as FarmPeriodSummary[]]));
  if (!playerIds.length) return result;
  return db
    .prepare(
      `SELECT p.player_id AS playerId,l.classification AS classification,s.number AS year,
         json_group_array(json_object('batting',p.batting,'pitching',p.pitching,
           'battingMissing',p.batting_missing,'pitchingMissing',p.pitching_missing)) AS totals
       FROM stats_player_totals p JOIN seasons s ON s.id=p.season_id
       JOIN leagues l ON l.id=s.league_id
       WHERE p.player_id IN (SELECT value FROM json_each(?)) AND l.competition_kind='farm'
         AND (? IS NULL OR s.number<=?)
       GROUP BY p.player_id,l.classification,s.number ORDER BY p.player_id,s.number DESC,l.classification`,
    )
    .all(JSON.stringify(playerIds), cutoffYear ?? null, cutoffYear ?? null)
    .reduce((periods, row) => {
      const entries = JSON.parse(String(row.totals)) as {
        batting: string;
        pitching: string;
        battingMissing: string;
        pitchingMissing: string;
      }[];
      const batting: Record<string, number> = {};
      const pitching: Record<string, number> = {};
      const battingMissing: Record<string, number> = {};
      const pitchingMissing: Record<string, number> = {};
      for (const entry of entries) {
        addTotals(batting, JSON.parse(entry.batting) as Record<string, number>);
        addTotals(pitching, JSON.parse(entry.pitching) as Record<string, number>);
        addTotals(battingMissing, JSON.parse(entry.battingMissing) as Record<string, number>);
        addTotals(pitchingMissing, JSON.parse(entry.pitchingMissing) as Record<string, number>);
      }
      const summary = {
        classification: String(row.classification) as FarmPeriodSummary['classification'],
        year: Number(row.year),
        games: Math.max(batting.g ?? 0, pitching.g ?? 0),
        batting,
        pitching,
        battingMissing,
        pitchingMissing,
      };
      periods.get(String(row.playerId))?.push(summary);
      return periods;
    }, result);
}

function addTotals(target: Record<string, number>, source: Record<string, number>) {
  for (const [key, value] of Object.entries(source)) target[key] = (target[key] ?? 0) + value;
}
