import type { DatabaseSync } from 'node:sqlite';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { TeamBoxScore } from '#models/game-result';
import { worldYear } from './clock.ts';

export interface InjuryExposure {
  readonly playerId: string;
  readonly clubId: string;
  readonly seasonId: string;
  readonly missed: number;
}

export function durationFactor(burden: number, age: number) {
  const ageFactor = Math.max(0, Math.min(1, (age - 25) / 15));
  return Math.min(1.5, 1 + Math.max(0, Math.min(1, burden)) * (0.5 + 0.5 * ageFactor));
}

export function injuryYears(db: DatabaseSync, id: string) {
  return db
    .prepare(
      `SELECT world_year AS year,count(*) AS scheduled,sum(missed) AS missed
    FROM injury_game_exposure WHERE player_id=? GROUP BY world_year ORDER BY world_year DESC LIMIT 3`,
    )
    .all(id) as unknown as { year: number; scheduled: number; missed: number }[];
}

export function readBurden(db: DatabaseSync, id: string) {
  const override = db
    .prepare('SELECT burden_override FROM player_time WHERE player_id=?')
    .get(id)?.burden_override;
  const years = injuryYears(db, id);
  let missed = 0,
    scheduled = 0;
  for (const [index, year] of years.entries()) {
    const weight = 0.5 ** index;
    missed += year.missed * weight;
    scheduled += year.scheduled * weight;
  }
  const observed = scheduled ? missed / scheduled : undefined;
  return {
    observed,
    effective: override == null ? (observed ?? 0) : Number(override),
    override,
    years,
  };
}

/** Read a market snapshot's burden in one query for the whole player pool. */
export function readBurdenBatch(db: DatabaseSync, ids: readonly string[]) {
  const rows = db
    .prepare(
      `WITH years AS (
    SELECT player_id,world_year,count(*) AS games,sum(missed) AS missed
    FROM injury_game_exposure WHERE player_id IN (SELECT value FROM json_each(?))
    GROUP BY player_id,world_year
  ), ranked AS (
    SELECT *,row_number() OVER(PARTITION BY player_id ORDER BY world_year DESC) AS rank FROM years
  ), burden AS (
    SELECT player_id,sum(missed * CASE rank WHEN 1 THEN 1.0 WHEN 2 THEN 0.5 ELSE 0.25 END) /
      sum(games * CASE rank WHEN 1 THEN 1.0 WHEN 2 THEN 0.5 ELSE 0.25 END) AS value
    FROM ranked WHERE rank<=3 GROUP BY player_id
  ) SELECT t.player_id,coalesce(t.burden_override,b.value,0) AS value FROM player_time t
    LEFT JOIN burden b ON b.player_id=t.player_id WHERE t.player_id IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(ids), JSON.stringify(ids));
  return new Map(rows.map((row) => [String(row.player_id), Number(row.value)]));
}

/** Capture membership and injury state before play. Completed games provide the denominator. */
export function freezeInjuryExposure(
  db: DatabaseSync,
  game: {
    id: string;
    seasonId: string;
    awaySeasonId: string | null;
    homeId: string;
    awayId: string;
    phase: string;
  },
  at: number,
) {
  if (
    game.phase !== 'regular' ||
    !db.prepare('SELECT aging_enabled FROM world_settings WHERE id=1').get()?.aging_enabled
  )
    return undefined;
  const season = db
    .prepare(
      `SELECT l.competition_kind FROM seasons s JOIN leagues l ON l.id=s.league_id WHERE s.id=?`,
    )
    .get(game.seasonId);
  if (season?.competition_kind !== 'ordinary') return undefined;
  const members = db
    .prepare(
      `SELECT m.player_id,m.team_id,EXISTS(
    SELECT 1 FROM player_injuries i WHERE i.player_id=m.player_id AND i.club_id=m.team_id
      AND (i.originating_game_id IS NULL OR i.originating_game_id<>$game)
      AND i.after_completed+i.games_out >
        (SELECT count(*) FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
         WHERE g.home_team_id=m.team_id OR g.away_team_id=m.team_id)
        + (i.originating_game_id IS NOT NULL AND NOT EXISTS(
          SELECT 1 FROM league_game_results r WHERE r.game_id=i.originating_game_id))
    ) AS missed
    FROM player_memberships m JOIN players p ON p.id=m.player_id
    WHERE m.ended_at IS NULL AND p.retired=0 AND m.team_id IN ($home,$away) ORDER BY m.player_id`,
    )
    .all({ $game: game.id, $home: game.homeId, $away: game.awayId });
  return {
    year: worldYear(at),
    players: members.map((row): InjuryExposure => ({
      playerId: String(row.player_id),
      clubId: String(row.team_id),
      seasonId: row.team_id === game.homeId ? game.seasonId : (game.awaySeasonId ?? game.seasonId),
      missed: Number(row.missed),
    })),
  };
}

function boxRoleUsage(box: TeamBoxScore) {
  const usage = new Map<
    string,
    { pa: number; field: number; dh: number; pitch: number; start: number }
  >();
  const get = (id: string) => {
    const entry = usage.get(id) ?? { pa: 0, field: 0, dh: 0, pitch: 0, start: 0 };
    usage.set(id, entry);
    return entry;
  };
  const designated = new Set<string>();
  for (const line of box.batting ?? [])
    get(line.playerId).pa =
      box.details?.batting[line.playerId]?.plateAppearances ?? line.atBats + line.walks;
  for (const line of box.fielding ?? []) {
    const entry = get(line.playerId);
    if (line.position === 'DH') designated.add(line.playerId);
    else entry.field += line.outs;
  }
  const teamOuts = Math.round((box.fielding ?? []).reduce((sum, line) => sum + line.outs, 0) / 9);
  const order = box.battingOrder ?? [];
  for (const id of designated) {
    const entry = get(id);
    const hitter = order.find((line) => line.playerId === id);
    const unambiguous =
      hitter &&
      hitter.roles.length === 1 &&
      hitter.roles[0] === 'DH' &&
      order.filter((line) => line.slot === hitter.slot).length === 1 &&
      entry.field === 0;
    if (unambiguous) entry.dh = teamOuts;
    else {
      // The box score cannot allocate DH time across replacements or position changes.
      entry.pa = 0;
      entry.field = 0;
    }
  }
  for (const line of box.pitchingAppearances ?? []) {
    const entry = get(line.playerId);
    entry.pitch += line.outs;
    if (line.started) entry.start += line.outs;
  }
  return usage;
}

export function recordInjuryExposure(db: DatabaseSync, gameId: string) {
  const row = db
    .prepare(
      `SELECT run.inputs,r.box_score FROM league_game_results r JOIN league_game_runs run
    ON run.game_id=r.game_id WHERE r.game_id=? AND r.counts_stats=1`,
    )
    .get(gameId);
  if (!row) return;
  const frozen = JSON.parse(String(row.inputs)) as FrozenGame;
  if (!frozen.injuryExposure) return;
  const boxes = JSON.parse(String(row.box_score)) as Partial<Record<'home' | 'away', TeamBoxScore>>;
  const usage = new Map([
    ...(boxes.home ? boxRoleUsage(boxes.home) : []),
    ...(boxes.away ? boxRoleUsage(boxes.away) : []),
  ]);
  const insert = db.prepare(`INSERT OR IGNORE INTO injury_game_exposure
    (game_id,player_id,club_id,season_id,world_year,missed,batting_pa,field_outs,dh_outs,pitching_outs,start_outs)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  for (const player of frozen.injuryExposure.players) {
    const entry = usage.get(player.playerId);
    insert.run(
      gameId,
      player.playerId,
      player.clubId,
      player.seasonId,
      frozen.injuryExposure.year,
      player.missed,
      entry?.pa ?? 0,
      entry?.field ?? 0,
      entry?.dh ?? 0,
      entry?.pitch ?? 0,
      entry?.start ?? 0,
    );
  }
}
