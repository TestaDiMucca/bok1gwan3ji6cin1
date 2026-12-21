import type { DatabaseSync } from 'node:sqlite';
import type { ManagedCohesion } from '#models/cohesion';
import type { Player } from '#models/exhibition';
import { recentPerformanceSamples } from '#server/baseball/league/analysis/recent-performance';
import { rosterCohesion, type CohesionPerson } from './compatibility.ts';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';

/** Restrict this read to ordinary clubs, including ordinary affiliates. */
export function ordinarySeason(db: DatabaseSync, teamId: string, seasonId?: string) {
  const row = db
    .prepare(
      `SELECT s.id FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id
     JOIN leagues l ON l.id=s.league_id
     WHERE sc.team_id=? AND l.competition_kind='ordinary' AND l.archived=0
       AND (? IS NULL OR s.id=?) ORDER BY s.number DESC LIMIT 1`,
    )
    .get(teamId, seasonId ?? null, seasonId ?? null);
  return row ? String(row.id) : undefined;
}

export function readCohesionRoster(db: DatabaseSync, teamId: string, seasonId: string) {
  const samples = recentPerformanceSamples(db, teamId, seasonId);
  const injured = new Set(readInjuredList(db, teamId).map(({ id }) => id));
  return db
    .prepare('SELECT id,player FROM club_roster WHERE team_id=? AND retired=0 ORDER BY id')
    .all(teamId)
    .filter((row) => !injured.has(String(row.id)))
    .map((row) => {
      const player = JSON.parse(String(row.player)) as Player;
      return {
        id: String(row.id),
        name: player.name,
        interests: player.interests,
        quirks: player.quirks,
        sample: samples[String(row.id)],
      } satisfies CohesionPerson & { name: string };
    });
}

export function readManagedCohesion(
  db: DatabaseSync,
  teamId: string,
  seasonId?: string,
): ManagedCohesion | undefined {
  const season = ordinarySeason(db, teamId, seasonId);
  if (!season) return undefined;
  const roster = readCohesionRoster(db, teamId, season);
  const result = rosterCohesion(roster);
  return {
    version: result.version,
    average: result.average,
    band: result.band,
    players: roster.map(({ id, name }) => ({ id, name, components: result.individuals[id] })),
  };
}
