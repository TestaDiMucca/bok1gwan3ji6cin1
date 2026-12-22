import type { DatabaseSync } from 'node:sqlite';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { parkTiers, type ParkTier, type ParkMaintenanceEvidence } from '#models/park';
import { inTransaction } from '#server/infrastructure/storage/database';
import { worldYear } from '#server/baseball/players/time/clock';

// Use drives wear. Funding restores at most ten points per year.
const policy = {
  version: 1 as const,
  wear: 5,
  useWear: 3,
  referenceGames: 81,
  restoration: 8,
  maximumFunding: 1.25,
  batchYears: 10,
};

export function maintenanceCondition(condition: number, games: number, average: number) {
  if (!games) return condition;
  average = Math.max(0, Math.min(policy.maximumFunding, average));
  return Math.max(
    0,
    Math.min(
      100,
      condition -
        policy.wear -
        policy.useWear * Math.min(games / policy.referenceGames, 1) +
        policy.restoration * average,
    ),
  );
}

type Share = { games: number; missingFunding: number; ratio: number };
type ParkUse = { total: Share; clubs: Map<string, Share> };
const empty = (): Share => ({ games: 0, missingFunding: 0, ratio: 0 });

/** Close prior world years using the park and funding recorded for each home game. */
export function processParkMaintenance(db: DatabaseSync, now: number) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='park_maintenance_years'").get())
    return false;
  const year = worldYear(now);
  if (!db.prepare('SELECT 1 FROM world_parks WHERE maintenance_year<? LIMIT 1').get(year))
    return false;
  const apply = () => {
    const parks = db
      .prepare(
        'SELECT id,tier,condition,maintenance_year FROM world_parks WHERE maintenance_year<?',
      )
      .all(year);
    const games = db.prepare(`SELECT r.completed_at,g.scheduled_at,g.home_team_id,run.inputs,
      a.annual_budget,a.farm_allowance,a.sponsorship_bonus,a.policy_version,attendance.park_id
      FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
      LEFT JOIN league_game_runs run ON run.game_id=r.game_id
      LEFT JOIN game_attendance attendance ON attendance.game_id=r.game_id
      JOIN seasons s ON s.id=g.season_id JOIN leagues l ON l.id=s.league_id
      LEFT JOIN club_season_ordinals o ON o.team_id=g.home_team_id AND o.season_id=g.season_id
      LEFT JOIN club_season_allocations a ON a.team_id=o.team_id AND a.club_season_ordinal=o.ordinal
      WHERE l.competition_kind='ordinary' AND r.forfeiting_side IS NULL
      AND coalesce(nullif(json_extract(run.inputs,'$.fixture.parkContext.id'),''),attendance.park_id,'')<>''
      AND coalesce(g.scheduled_at,r.completed_at)>=? AND coalesce(g.scheduled_at,r.completed_at)<?
    `);
    const years = new Map<number, Map<string, ParkUse>>();
    function evidence(year: number) {
      const cached = years.get(year);
      if (cached) return cached;
      const usage = new Map<string, ParkUse>();
      // Query a wider interval, then apply the world time zone at each edge.
      const start = Date.UTC(year, 0, 1) - 2 * 86400000;
      const end = Date.UTC(year + 1, 0, 1) + 2 * 86400000;
      for (const game of games.all(start, end)) {
        if (worldYear(Number(game.scheduled_at ?? game.completed_at)) !== year) continue;
        const frozen = game.inputs
          ? (JSON.parse(String(game.inputs)) as {
              fixture?: { parkContext?: { id?: string; tier?: ParkTier } };
            })
          : {};
        const id =
          frozen.fixture?.parkContext?.id ??
          (game.park_id == null ? undefined : String(game.park_id));
        if (!id) continue;
        const { ratio, known } = fundingShare(game, frozen.fixture?.parkContext?.tier);
        const park = usage.get(id) ?? { total: empty(), clubs: new Map<string, Share>() };
        const clubId = String(game.home_team_id);
        const club = park.clubs.get(clubId) ?? empty();
        for (const share of [park.total, club]) {
          share.games++;
          share.ratio += ratio;
          if (!known) share.missingFunding++;
        }
        park.clubs.set(clubId, club);
        usage.set(id, park);
      }
      years.set(year, usage);
      return usage;
    }
    const update = db.prepare(
      'UPDATE world_parks SET condition=?,maintenance_year=?,maintenance_evidence=?,revision=revision+1 WHERE id=? AND maintenance_year=?',
    );
    const receipt = db.prepare(
      'INSERT INTO park_maintenance_years(park_id,year,evidence,condition_before,condition_after) VALUES(?,?,?,?,?)',
    );
    for (const park of parks) {
      let last = Number(park.maintenance_year),
        condition = Number(park.condition);
      for (let n = 0; n < policy.batchYears && last < year; n++) {
        const use = evidence(last).get(String(park.id));
        const count = use?.total.games ?? 0;
        const gap = count === 0 && last < year - 1;
        const ratio = count ? use!.total.ratio / count : null;
        const next = ratio === null ? condition : maintenanceCondition(condition, count, ratio);
        const result: ParkMaintenanceEvidence = {
          policy: policy.version,
          year: last,
          games: count,
          missingFunding: use?.total.missingFunding ?? 0,
          fundingRatio: ratio,
          gap,
          clubs: [...(use?.clubs ?? [])].map(([teamId, club]) => ({
            teamId,
            games: club.games,
            missingFunding: club.missingFunding,
            fundingRatio: club.ratio / club.games,
          })),
        };
        const json = JSON.stringify(result);
        receipt.run(park.id, last, json, condition, next);
        update.run(next, last + 1, json, park.id, last);
        condition = next;
        last++;
      }
    }
    return true;
  };
  return db.isTransaction ? apply() : inTransaction(db, apply);
}

function fundingShare(game: Record<string, unknown>, tier?: ParkTier) {
  const version = String(game.policy_version).split('+')[0];
  const known =
    game.annual_budget != null &&
    tier &&
    parkTiers.includes(tier) &&
    (version === initialFinancialPolicy.fundingVersion ||
      version === 'manual-' + initialFinancialPolicy.fundingVersion);
  if (!known || !tier) return { ratio: 1, known: false };
  const base =
    Number(game.annual_budget) -
    Number(game.farm_allowance ?? 0) -
    Number(game.sponsorship_bonus ?? 0);
  return {
    ratio: Math.max(
      0,
      Math.min(policy.maximumFunding, base / initialFinancialPolicy.baseBudgets[tier]),
    ),
    known: true,
  };
}
