import type { DatabaseSync } from 'node:sqlite';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { CityAttendance } from '#models/world/civic-economy';
import { civicDay } from '#server/world/civic/calendar';
import { recordTicketReceipt } from '#server/baseball/offseason/finance/ticket-receipts';
import { regionalAudience } from './audience.ts';

// Estimate demand as a share of the local and rail audience. One or more events raise that estimate once.
const demandShare = 0.08;
const eventDemandMultiplier = 1.15;
const attendancePolicyVersion = 1;
const attendanceListLimit = 12;

export function recordGameAttendance(db: DatabaseSync, game: string) {
  const row = db
    .prepare(
      `SELECT g.home_team_id AS teamId,g.scheduled_at AS scheduledAt,
      g.home_time_zone AS timeZone,r.completed_at AS completedAt,run.inputs
    FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
    JOIN league_game_runs run ON run.game_id=r.game_id
    WHERE r.game_id=? AND r.forfeiting_side IS NULL AND r.counts_stats=1
      AND NOT EXISTS (SELECT 1 FROM game_attendance WHERE game_id=r.game_id)`,
    )
    .get(game);
  if (!row) return;
  const fixture = (JSON.parse(String(row.inputs)) as FrozenGame).fixture;
  const park = fixture.parkContext;
  if (!park) return;
  const dated = row.scheduledAt !== null;
  const day = civicDay(
    Number(row.scheduledAt ?? row.completedAt),
    typeof row.timeZone === 'string' ? row.timeZone : undefined,
  );
  const events = dated
    ? db
        .prepare(
          `SELECT id FROM city_events
    WHERE city_id=? AND day=? AND cancelled=0 ORDER BY id`,
        )
        .all(park.cityId, day)
    : [];
  const audience = regionalAudience(db)[String(row.teamId)] ?? 0;
  const population = Number(
    db.prepare('SELECT population FROM world_cities WHERE id=?').get(park.cityId)?.population ?? 0,
  );
  const demand =
    (population + audience) * demandShare * (events.length ? eventDemandMultiplier : 1);
  const booked = dated
    ? db
        .prepare(
          `SELECT capacity, sum(admissions) OVER () AS used
        FROM game_attendance WHERE park_id=? AND day=? AND dated=1 ORDER BY rowid LIMIT 1`,
        )
        .get(park.id, day)
    : undefined;
  // Capacity increases apply on the next date. A smaller park configuration still limits this game.
  const remaining = Math.max(
    0,
    Math.min(park.capacity, Number(booked?.capacity ?? park.capacity)) - Number(booked?.used ?? 0),
  );
  const admissions = Math.min(remaining, Math.floor(demand));
  db.prepare(
    `INSERT INTO game_attendance(game_id,city_id,park_id,club,day,dated,capacity,admissions,event_ids,population,audience,policy_version)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    game,
    park.cityId,
    park.id,
    fixture.home.name,
    day,
    Number(dated),
    park.capacity,
    admissions,
    JSON.stringify(events.map(({ id }) => id)),
    population,
    audience,
    attendancePolicyVersion,
  );
  recordTicketReceipt(db, game, String(row.teamId), admissions);
}

export function readCityAttendance(db: DatabaseSync, city: string): CityAttendance[] {
  return db
    .prepare(
      `SELECT game_id AS gameId,club,day,dated,admissions,capacity FROM game_attendance
    WHERE city_id=? ORDER BY day DESC,game_id LIMIT ?`,
    )
    .all(city, attendanceListLimit)
    .map((row) => ({
      ...(row as unknown as Omit<CityAttendance, 'dated'>),
      dated: Boolean(row.dated),
    }));
}
