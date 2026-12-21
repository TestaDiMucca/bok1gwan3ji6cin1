import type { DatabaseSync } from 'node:sqlite';
import type { Position } from '#models/exhibition';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import { retirementPolicy as policy } from '#data/offseason/retirement-policy';
import { randomFor } from '#helpers/generation/selection';
import { battingValue, defenseValue } from '#simulation/decisions/managers/manager';
import {
  canCover,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';
import { pitchingStrength } from '#server/baseball/offseason/evaluation/valuation';
import { readScrubPool, scrubPoolSource } from '#server/baseball/simulation/scrub/freeze';
import type { ScrubPerson } from '#server/baseball/simulation/scrub/roster';
import { recordMarketActivity } from './report.ts';
import { transitionRetiredPlayer } from '#server/baseball/players/time/transitions';
import { worldYear } from '#server/baseball/players/time/clock';

type PoolPosition = Position | 'P';
const positions: readonly PoolPosition[] = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'P'];

function covers(person: ScrubPerson, position: PoolPosition) {
  if (position === 'P') return person.role === 'pitcher';
  return (
    person.role === 'batter' &&
    canCover(withTrainedPositions(person.profile as LeagueBatter), position)
  );
}

function protectedByPool(
  person: ScrubPerson,
  size: number,
  counts: ReadonlyMap<PoolPosition, number>,
) {
  if (size <= policy.minimumScrubPlayers) return true;
  return positions.some(
    (position) =>
      covers(person, position) && (counts.get(position) ?? 0) <= policy.minimumPerPosition,
  );
}

export function retirementChance(
  streak: number,
  person: ScrubPerson,
  poolSize: number,
  aging = true,
) {
  if (streak <= policy.protectedMarkets) return 0;
  const ability =
    person.role === 'pitcher'
      ? pitchingStrength((person.profile as LeaguePitcher).pitchingProfile)
      : (battingValue(person.profile as LeagueBatter) +
          defenseValue(person.profile as LeagueBatter)) /
        2;
  const age = person.profile.age ?? policy.ageReference;
  const surplus = Math.max(0, poolSize - policy.minimumScrubPlayers) / Math.max(1, poolSize);
  const chance =
    policy.initialChance +
    (streak - policy.protectedMarkets - 1) * policy.chancePerMarket +
    (streak > policy.increasedChanceAfter ? policy.lateBonus : 0) +
    (aging ? Math.max(0, age - policy.ageReference) * policy.ageWeight : 0) -
    ability * policy.abilityWeight +
    surplus * policy.surplusWeight;
  return Math.max(0, Math.min(policy.maximumChance, chance));
}

/** Read the next eligible market's chance without advancing the unsigned count. */
export function readRetirementLikelihood(db: DatabaseSync, playerId: string): number | undefined {
  const streak = Number(
    db.prepare('SELECT count FROM player_unsigned_streaks WHERE player_id=?').get(playerId)
      ?.count ?? 0,
  );
  if (streak < policy.protectedMarkets) return undefined;
  const pool = readScrubPool(db);
  const person = pool.find(({ profile }) => profile.id === playerId);
  if (!person) return undefined;
  const counts = new Map(
    positions.map((position) => [position, pool.filter((entry) => covers(entry, position)).length]),
  );
  return protectedByPool(person, pool.length, counts)
    ? undefined
    : retirementChance(streak + 1, person, pool.length);
}

/** Count equivalent coverage profiles in SQLite and read full profiles only for candidates. */
function poolCoverage(db: DatabaseSync) {
  const groups = db
    .prepare(
      `SELECT p.role,min(p.player) AS player,count(*) AS n
    ${scrubPoolSource}
    GROUP BY p.role,json_extract(p.player,'$.position'),json_extract(p.player,'$.secondaryPositions'),
      json_extract(p.player,'$.trainedPositions'),json_extract(p.player,'$.throws'),
      json_extract(p.player,'$.superUtilityActive'),
      CASE WHEN json_extract(p.player,'$.superUtilityActive') THEN json_extract(p.player,'$.quirks') END`,
    )
    .all();
  const counts = new Map<PoolPosition, number>(positions.map((position) => [position, 0]));
  let size = 0;
  for (const group of groups) {
    const n = Number(group.n);
    const person: ScrubPerson = {
      role: group.role as ScrubPerson['role'],
      profile: JSON.parse(String(group.player)),
      readiness: 0,
      timeOverrides: {},
    };
    size += n;
    for (const position of positions)
      if (covers(person, position)) counts.set(position, counts.get(position)! + n);
  }
  return { size, counts };
}

/** Process a bounded, stable batch after the last market round. */
export function finishPoolMarket(db: DatabaseSync, seasonId: string, now: number): boolean {
  db.prepare('INSERT OR IGNORE INTO market_pool_runs(season_id,completed_at) VALUES(?,?)').run(
    seasonId,
    now,
  );
  const candidates = db
    .prepare(
      `SELECT c.player_id,s.seed FROM market_pool_candidates c
    JOIN seasons s ON s.id=c.season_id LEFT JOIN player_market_exposures e
      ON e.season_id=c.season_id AND e.player_id=c.player_id
    WHERE c.season_id=? AND e.player_id IS NULL ORDER BY c.player_id LIMIT ?`,
    )
    .all(seasonId, policy.batchSize);
  if (!candidates.length) return false;
  const pool = new Map(
    readScrubPool(
      db,
      candidates.map((candidate) => String(candidate.player_id)),
    ).map((person) => [person.profile.id, person]),
  );
  const coverage = poolCoverage(db);
  let size = coverage.size;
  const { counts } = coverage;
  const available =
    db.prepare(`SELECT 1 FROM players p WHERE p.id=? AND p.retired=0 AND p.public_known=1
    AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=p.id AND m.ended_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=p.id AND c.status='active')
    AND NOT EXISTS(SELECT 1 FROM offseason_offers o WHERE o.player_id=p.id AND o.status='live')`);
  const increment = db.prepare(`INSERT INTO player_unsigned_streaks(player_id,count) VALUES(?,1)
    ON CONFLICT(player_id) DO UPDATE SET count=count+1 RETURNING count`);
  const receipt = db.prepare(
    'INSERT INTO player_market_exposures(season_id,player_id,outcome,streak) VALUES(?,?,?,?)',
  );
  const aging = Boolean(
    db.prepare('SELECT aging_enabled FROM world_settings WHERE id=1').get()?.aging_enabled,
  );
  for (const candidate of candidates) {
    const id = String(candidate.player_id);
    if (!available.get(id)) {
      receipt.run(seasonId, id, 'unavailable', 0);
      continue;
    }
    const streak = Number(increment.get(id)!.count);
    const person = pool.get(id);
    const intent =
      aging && db.prepare('SELECT 1 FROM player_career_intents WHERE player_id=?').get(id);
    const reviewed =
      aging &&
      db
        .prepare(
          "SELECT 1 FROM career_year_reviews WHERE person_kind='player' AND person_id=? AND world_year=?",
        )
        .get(id, worldYear(now));
    const retire =
      person &&
      streak > policy.protectedMarkets &&
      !protectedByPool(person, size, counts) &&
      (reviewed
        ? Boolean(intent)
        : randomFor(Number(candidate.seed), `retirement/${seasonId}/${id}`)() <
          retirementChance(streak, person, size, aging));
    if (retire) {
      db.prepare('UPDATE players SET retired=1,revision=revision+1 WHERE id=?').run(id);
      transitionRetiredPlayer(db, id, now);
      db.prepare('DELETE FROM player_career_intents WHERE player_id=?').run(id);
      recordMarketActivity(db, seasonId, `retirement/${id}`, 'retired');
      pool.delete(id);
      size--;
      for (const position of positions)
        if (covers(person, position)) counts.set(position, counts.get(position)! - 1);
    }
    receipt.run(seasonId, id, retire ? 'retired' : 'exposed', streak);
  }
  return true;
}
