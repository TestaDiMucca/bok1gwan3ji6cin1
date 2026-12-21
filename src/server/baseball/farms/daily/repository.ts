import { compactFarmGame, pruneFarmHistory } from './retention.ts';
export { pruneFarmHistory } from './retention.ts';
import { randomFor } from '#helpers/generation/selection';
import { defaultLeagueRules } from '#data/generation/league-defaults';
import { farmRosterPolicy } from '#data/farm-policy';
import type { FarmSettings } from '#models/farms';
import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionSnapshot } from '#models/exhibition';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { readSeason } from '#server/baseball/league/repository';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { startGameWrite } from '#server/baseball/league/history/game-checkpoints';
import { latestSlot, localDate, nextSlot } from '#server/baseball/simulation/scrub/runtime/slots';
import { conflict, invalid } from '#server/application/management/errors';
import { participation } from '#server/baseball/statistics/summaries/participation';
import type { GameEvent } from '#models/game-result';

const defaultTime = '19:00';
const maxFarmPoolTeams = 256;
const gamesPerFarmBatch = 4;
const poolClasses = ['earth', 'moon'] as const;
const employerInOffseason = `EXISTS(SELECT 1 FROM offseason_windows w JOIN seasons s ON s.id=w.season_id
         JOIN season_clubs sc ON sc.season_id=w.season_id
         WHERE sc.team_id=f.parent_team_id AND w.phase IN ('renewing','market','repair')
         AND NOT EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id AND n.number>s.number AND n.schedule_published=1))`;
type FarmSnapshot = Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;

export type FarmDailyWrite =
  | { readonly kind: 'initialize'; readonly now: number; readonly timeZone: string }
  | {
      readonly kind: 'settings';
      readonly now: number;
      readonly revision: number;
      readonly enabled: boolean;
      readonly dailyTime: string;
    }
  | { readonly kind: 'claim'; readonly now: number }
  | { readonly kind: 'prepare'; readonly now: number };

export function readFarmSettings(db: DatabaseSync): FarmSettings {
  const row = db.prepare('SELECT * FROM farm_settings WHERE singleton=1').get();
  if (!row) throw new Error('Farm settings have not been initialized.');
  return {
    enabled: Boolean(row.enabled),
    dailyTime: String(row.daily_time),
    timeZone: String(row.time_zone),
    effectiveFrom: Number(row.effective_from),
    lastDate: row.last_date == null ? undefined : String(row.last_date),
    lastOutcome: (row.last_outcome ?? undefined) as FarmSettings['lastOutcome'],
    revision: Number(row.revision),
  };
}

export function applyFarmDailyWrite(db: DatabaseSync, write: FarmDailyWrite) {
  if (!db.isTransaction) throw new Error('Farm-day writes require a writer transaction.');
  if (write.kind === 'initialize') {
    db.prepare(
      'INSERT OR IGNORE INTO farm_settings(singleton,enabled,daily_time,time_zone,effective_from) VALUES(1,1,?,?,?)',
    ).run(defaultTime, write.timeZone, write.now);
    return;
  }
  if (write.kind === 'settings') return saveFarmSettings(db, write);
  if (write.kind === 'claim') return claimFarmDay(db, write.now);
  return prepareFarmDayBatch(db, write.now);
}

export function pendingFarmDay(db: DatabaseSync) {
  const day = db
    .prepare(
      "SELECT local_date AS localDate,status FROM farm_days WHERE status IN ('preparing','playing') ORDER BY local_date LIMIT 1",
    )
    .get();
  if (!day) return undefined;
  return {
    date: String(day.localDate),
    status: String(day.status) as 'preparing' | 'playing',
    games:
      String(day.status) === 'playing'
        ? (db
            .prepare(
              `SELECT d.game_id AS gameId,r.status,r.cursor,r.inputs,r.snapshot FROM farm_day_teams d
         JOIN scheduled_games g ON g.id=d.game_id LEFT JOIN league_game_runs r ON r.game_id=g.id
         WHERE d.local_date=? AND d.bye=0 AND d.team_id=g.home_team_id
           AND (r.status IS NULL OR r.status<>'final' OR NOT EXISTS(
             SELECT 1 FROM farm_final_receipts f WHERE f.game_id=d.game_id))
         ORDER BY d.game_id LIMIT 1`,
            )
            .all(day.localDate) as unknown as FarmDayGame[])
        : [],
  };
}

export interface FarmDayGame {
  readonly gameId: string;
  readonly status: 'live' | 'final' | null;
  readonly cursor: number | null;
  readonly inputs: string | null;
  readonly snapshot: string | null;
}

export function pendingFarmSlot(db: DatabaseSync, now: number) {
  const settings = readFarmSettings(db);
  const scrubSettings = {
    revision: settings.revision,
    enabled: settings.enabled,
    pitchMs: null,
    time: settings.dailyTime,
    timeZone: settings.timeZone,
    effectiveFrom: settings.effectiveFrom,
    lastDate: settings.lastDate,
  };
  const due = latestSlot(scrubSettings, now);
  if (due) return due;
  const at = nextSlot(scrubSettings, now);
  return at === undefined ? undefined : { at, date: localDate(at, settings.timeZone) };
}

export function finalizeFarmGame(db: DatabaseSync, gameId: string, now: number) {
  if (!db.isTransaction) throw new Error('Farm finals require a writer transaction.');
  if (db.prepare('SELECT 1 FROM farm_final_receipts WHERE game_id=?').get(gameId)) return;
  const row = db
    .prepare('SELECT inputs,snapshot FROM league_game_runs WHERE game_id=?')
    .get(gameId);
  if (!row) conflict('The farm game is no longer available.');
  const frozen = JSON.parse(String(row.inputs)) as FrozenGame;
  const snapshot = JSON.parse(String(row.snapshot)) as FarmSnapshot;
  if (snapshot.status !== 'final') conflict('The farm game is not final.');
  const receipt = db
    .prepare(
      `INSERT INTO farm_final_receipts(game_id,local_date,processed_at)
     SELECT ?,local_date,? FROM farm_day_teams WHERE game_id=? LIMIT 1`,
    )
    .run(gameId, now, gameId);
  if (!receipt.changes) conflict('The farm game is not part of a claimed farm day.');
  const result = snapshot.result;
  const events = db
    .prepare('SELECT event FROM league_game_events WHERE game_id=? ORDER BY sequence')
    .all(gameId)
    .map(({ event }) => JSON.parse(String(event)) as GameEvent);
  if (result.forfeit?.stage !== 'pregame') {
    for (const side of ['away', 'home'] as const) {
      const used = participation(
        result[side],
        frozen.fixture[side],
        result,
        side,
        frozen.engine,
        events,
      );
      for (const id of used.keys())
        db.prepare(
          `INSERT INTO farm_day_player_claims(local_date,player_id,game_id)
           SELECT local_date,?,? FROM farm_day_teams WHERE game_id=? LIMIT 1`,
        ).run(id, gameId, gameId);
    }
  }
  db.prepare("UPDATE league_game_runs SET status='final' WHERE game_id=?").run(gameId);
  const date = db
    .prepare('SELECT local_date AS date FROM farm_final_receipts WHERE game_id=?')
    .get(gameId)?.date;
  if (date == null) conflict('The farm final receipt is unavailable.');
  const localDate = String(date);
  const unfinished = db
    .prepare(
      `SELECT 1 FROM farm_day_teams d JOIN league_game_runs r ON r.game_id=d.game_id
       WHERE d.local_date=? AND d.bye=0 AND r.status<>'final' LIMIT 1`,
    )
    .get(localDate);
  compactFarmGame(db, gameId);
  if (!unfinished) {
    completeFarmDay(db, localDate, now, 'played');
    pruneFarmHistory(db, localDate);
  }
}

function saveFarmSettings(db: DatabaseSync, write: Extract<FarmDailyWrite, { kind: 'settings' }>) {
  if (typeof write.enabled !== 'boolean' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(write.dailyTime))
    invalid('Choose a daily time in HH:MM format.');
  const previous = readFarmSettings(db);
  if (previous.revision !== write.revision) conflict();
  const changed = previous.enabled !== write.enabled || previous.dailyTime !== write.dailyTime;
  db.prepare(
    `UPDATE farm_settings SET enabled=?,daily_time=?,effective_from=?,revision=revision+1
     WHERE singleton=1`,
  ).run(Number(write.enabled), write.dailyTime, changed ? write.now : previous.effectiveFrom);
}

function claimFarmDay(db: DatabaseSync, now: number) {
  const pending = db
    .prepare("SELECT 1 FROM farm_days WHERE status IN ('preparing','playing') LIMIT 1")
    .get();
  if (pending) return;
  const settings = readFarmSettings(db);
  const slot = latestSlot(
    {
      revision: settings.revision,
      enabled: settings.enabled,
      pitchMs: null,
      time: settings.dailyTime,
      timeZone: settings.timeZone,
      effectiveFrom: settings.effectiveFrom,
      lastDate: settings.lastDate,
    },
    now,
  );
  if (!slot || db.prepare('SELECT 1 FROM farm_days WHERE local_date=?').get(slot.date)) return;
  if (settings.lastDate) {
    const from = shiftDate(settings.lastDate, 1);
    const to = shiftDate(slot.date, -1);
    if (from <= to)
      db.prepare(
        'INSERT OR IGNORE INTO farm_skipped_ranges(first_date,last_date,recorded_at) VALUES(?,?,?)',
      ).run(from, to, now);
  }
  db.prepare(
    `INSERT INTO farm_days(local_date,settings_revision,status,claimed_at,scheduled_at)
     VALUES(?,?,'preparing',?,?)`,
  ).run(slot.date, settings.revision, now, slot.at);
  for (const leagueClass of poolClasses) {
    if (!queuePoolBatches(db, slot.date, leagueClass)) {
      blockFarmDay(
        db,
        slot.date,
        now,
        `The ${leagueClass} farm pool exceeds ${maxFarmPoolTeams} teams.`,
      );
      return;
    }
  }
  const pendingBatches = Number(
    db
      .prepare(
        "SELECT count(*) AS count FROM farm_day_build_batches WHERE local_date=? AND status='pending'",
      )
      .get(slot.date)?.count ?? 0,
  );
  if (!pendingBatches) completeFarmDay(db, slot.date, now, 'off-day');
}

function queuePoolBatches(
  db: DatabaseSync,
  date: string,
  leagueClass: (typeof poolClasses)[number],
): boolean {
  const teams = db
    .prepare(
      `SELECT t.id,t.time_zone,t.revision FROM club_farm_links f JOIN farm_provisioning p ON p.parent_team_id=f.parent_team_id
       JOIN teams t ON t.id=f.farm_team_id JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
       WHERE f.kind='automatic' AND f.active=1 AND p.status='ready' AND l.competition_kind='farm'
       AND NOT (${employerInOffseason})
       AND l.classification=? ORDER BY t.id LIMIT ?`,
    )
    .all(leagueClass, maxFarmPoolTeams + 1) as {
    id: string;
    time_zone: string;
    revision: number;
  }[];
  if (teams.length > maxFarmPoolTeams) return false;
  if (!teams.length) return true;
  const pairs = pairFarmTeams(
    db,
    date,
    leagueClass,
    teams.map(({ id }) => id),
  );
  const insert = db.prepare(
    'INSERT INTO farm_day_build_batches(local_date,league_class,batch_index,team_ids) VALUES(?,?,?,?)',
  );
  let batchIndex = 0;
  let current: string[] = [];
  const flush = () => {
    if (!current.length) return;
    insert.run(date, leagueClass, batchIndex++, JSON.stringify(current));
    current = [];
  };
  for (const pair of pairs) {
    if ('bye' in pair) {
      flush();
      insert.run(date, leagueClass, batchIndex++, JSON.stringify([pair.bye]));
      continue;
    }
    current.push(pair.away, pair.home);
    if (current.length === gamesPerFarmBatch * 2) flush();
  }
  flush();
  return true;
}

function prepareFarmDayBatch(db: DatabaseSync, now: number) {
  const day = db
    .prepare(
      "SELECT local_date AS date,status FROM farm_days WHERE status='preparing' ORDER BY local_date LIMIT 1",
    )
    .get();
  if (!day) return;
  const date = String(day.date);
  const batch = db
    .prepare(
      `SELECT league_class AS leagueClass,batch_index AS batchIndex,team_ids AS teamIds
     FROM farm_day_build_batches WHERE local_date=? AND status='pending'
     ORDER BY league_class,batch_index LIMIT 1`,
    )
    .get(date) as
    { leagueClass: (typeof poolClasses)[number]; batchIndex: number; teamIds: string } | undefined;
  if (!batch) {
    const games = Number(
      db
        .prepare(
          'SELECT count(*) AS count FROM farm_day_teams WHERE local_date=? AND game_id IS NOT NULL',
        )
        .get(date)?.count ?? 0,
    );
    activateFarmDay(db, date, now, games);
    return;
  }
  db.exec('SAVEPOINT farm_prepare_batch');
  try {
    const ids = JSON.parse(batch.teamIds) as string[];
    const teams = refreshFarmTeams(db, ids, batch.leagueClass);
    const valid = teams.length === ids.length && teams.every(({ id }) => ids.includes(id));
    if (!valid) {
      db.exec('ROLLBACK TO farm_prepare_batch');
      db.exec('RELEASE farm_prepare_batch');
      discardPreparedFarmGames(db, date);
      blockFarmDay(
        db,
        date,
        now,
        'A farm assignment changed while the daily slate was being prepared.',
      );
      return;
    }
    const year = Number(date.slice(0, 4));
    const at = Number(
      db.prepare('SELECT scheduled_at AS scheduledAt FROM farm_days WHERE local_date=?').get(date)
        ?.scheduledAt,
    );
    const period = ensureFarmPeriod(db, batch.leagueClass, year, ids);
    const games = buildFarmGames(
      db,
      date,
      at,
      period,
      batch.leagueClass,
      ids,
      teams,
      batch.batchIndex,
    );
    db.prepare(
      "UPDATE farm_day_build_batches SET status='done',game_count=? WHERE local_date=? AND league_class=? AND batch_index=?",
    ).run(games, date, batch.leagueClass, batch.batchIndex);
    db.exec('RELEASE farm_prepare_batch');
    const remaining = db
      .prepare(
        "SELECT 1 FROM farm_day_build_batches WHERE local_date=? AND status='pending' LIMIT 1",
      )
      .get(date);
    if (!remaining) {
      const count = Number(
        db
          .prepare(
            'SELECT count(*) AS count FROM farm_day_teams WHERE local_date=? AND game_id IS NOT NULL',
          )
          .get(date)?.count ?? 0,
      );
      activateFarmDay(db, date, now, count);
    }
  } catch (error) {
    db.exec('ROLLBACK TO farm_prepare_batch');
    db.exec('RELEASE farm_prepare_batch');
    discardPreparedFarmGames(db, date);
    blockFarmDay(
      db,
      date,
      now,
      error instanceof Error ? error.message : 'The farm slate could not be prepared.',
    );
  }
}

function refreshFarmTeams(
  db: DatabaseSync,
  ids: readonly string[],
  leagueClass: (typeof poolClasses)[number],
) {
  const context = db.prepare(
    `SELECT farm.id,farm.time_zone AS timeZone,farm.revision,farm.city_id AS cityId,farm.park_id AS parkId,
       parent.city_id AS parentCityId,parent.park_id AS parentParkId,parent.time_zone AS parentTimeZone
     FROM club_farm_links f JOIN farm_provisioning p ON p.parent_team_id=f.parent_team_id
     JOIN teams parent ON parent.id=f.parent_team_id JOIN teams farm ON farm.id=f.farm_team_id
     JOIN divisions d ON d.id=farm.division_id JOIN leagues l ON l.id=d.league_id
     WHERE f.farm_team_id=? AND f.kind='automatic' AND f.active=1 AND p.status='ready'
       AND l.competition_kind='farm' AND l.classification=?`,
  );
  const update = db.prepare(
    `UPDATE teams SET city_id=?,park_id=?,time_zone=?,revision=revision+1 WHERE id=?
     AND (city_id IS NOT ? OR park_id IS NOT ? OR time_zone IS NOT ?)`,
  );
  const teams: { id: string; time_zone: string; revision: number }[] = [];
  for (const id of ids) {
    const row = context.get(id, leagueClass) as
      | {
          id: string;
          timeZone: string;
          revision: number;
          cityId: string | null;
          parkId: string | null;
          parentCityId: string | null;
          parentParkId: string | null;
          parentTimeZone: string;
        }
      | undefined;
    if (!row) continue;
    update.run(
      row.parentCityId,
      row.parentParkId,
      row.parentTimeZone,
      id,
      row.parentCityId,
      row.parentParkId,
      row.parentTimeZone,
    );
    const changed =
      row.cityId !== row.parentCityId ||
      row.parkId !== row.parentParkId ||
      row.timeZone !== row.parentTimeZone;
    teams.push({
      id: row.id,
      time_zone: row.parentTimeZone,
      revision: row.revision + Number(changed),
    });
  }
  return teams;
}

function discardPreparedFarmGames(db: DatabaseSync, date: string) {
  const games = 'SELECT game_id FROM farm_day_teams WHERE local_date=? AND game_id IS NOT NULL';
  db.prepare(`DELETE FROM league_game_events WHERE game_id IN (${games})`).run(date);
  db.prepare(`DELETE FROM league_game_results WHERE game_id IN (${games})`).run(date);
  db.prepare(`DELETE FROM league_game_runs WHERE game_id IN (${games})`).run(date);
  db.prepare(`DELETE FROM scheduled_games WHERE id IN (${games})`).run(date);
}

function buildFarmGames(
  db: DatabaseSync,
  date: string,
  at: number,
  season: NonNullable<ReturnType<typeof readSeason>>,
  leagueClass: (typeof poolClasses)[number],
  ids: readonly string[],
  teams: { id: string; time_zone: string; revision: number }[],
  batchIndex: number,
) {
  if (!season) throw new Error('The farm period is unavailable.');
  const insertGame = db.prepare(
    `INSERT INTO scheduled_games(id,season_id,slate,slot,away_team_id,home_team_id,phase,scheduled_at,home_time_zone)
     VALUES(?,?,?,?,?,?,'regular',?,?)`,
  );
  const insertDayTeam = db.prepare(
    'INSERT INTO farm_day_teams(local_date,team_id,league_class,bye,team_revision,game_id) VALUES(?,?,?,?,?,?)',
  );
  const held = new Set(
    db
      .prepare(
        `SELECT f.farm_team_id AS id FROM club_farm_links f
    WHERE f.farm_team_id IN (SELECT value FROM json_each(?)) AND (${employerInOffseason})`,
      )
      .all(JSON.stringify(ids))
      .map(({ id }) => String(id)),
  );
  let slot = 0;
  for (let index = 0; index < ids.length; index += 2) {
    const awayId = ids[index];
    const homeId = ids[index + 1];
    if (!homeId || held.has(awayId) || held.has(homeId)) {
      for (const teamId of homeId ? [awayId, homeId] : [awayId]) {
        const bye = teams.find(({ id }) => id === teamId)!;
        insertDayTeam.run(date, teamId, leagueClass, 1, bye.revision, null);
      }
      continue;
    }
    const gameSlot = batchIndex * gamesPerFarmBatch + slot + 1;
    const gameId = `farm-game:${leagueClass}:${date}:${gameSlot}`;
    const away = teams.find(({ id }) => id === awayId)!;
    const home = teams.find(({ id }) => id === homeId)!;
    insertGame.run(
      gameId,
      season.id,
      dayOfYear(date),
      gameSlot,
      awayId,
      homeId,
      at,
      home.time_zone,
    );
    const fixture = {
      id: gameId,
      seasonId: season.id,
      awaySeasonId: null,
      homeId,
      awayId,
      scheduledAt: at,
      phase: 'regular' as const,
    };
    const frozen = freezeGame(
      db,
      new Map([[season.id, season]]),
      fixture,
      dayOfYear(date),
      undefined,
      undefined,
      at,
    );
    const initial = createPlayback(frozen).snapshot();
    const start = startGameWrite(gameId, frozen, initial);
    db.prepare(start.sql).run(...start.values);
    insertDayTeam.run(date, awayId, leagueClass, 0, away.revision, gameId);
    insertDayTeam.run(date, homeId, leagueClass, 0, home.revision, gameId);
    slot++;
  }
  return slot;
}

function blockFarmDay(db: DatabaseSync, date: string, now: number, reason: string) {
  db.prepare(
    "UPDATE farm_days SET status='blocked',finished_at=?,blocked_reason=? WHERE local_date=? AND status='preparing'",
  ).run(now, reason.slice(0, 500), date);
  db.prepare("UPDATE farm_settings SET last_date=?,last_outcome='blocked' WHERE singleton=1").run(
    date,
  );
}

function ensureFarmPeriod(
  db: DatabaseSync,
  leagueClass: (typeof poolClasses)[number],
  year: number,
  teamIds: readonly string[],
) {
  const leagueId = `__farm_pool__${leagueClass}`;
  const divisionId = `__farm_division__${leagueClass}`;
  const id = `farm-period:${leagueClass}:${year}`;
  const seed = Math.floor(
    randomFor(farmRosterPolicy.bootstrapSeed, `period/${leagueClass}/${year}`)() * 2 ** 32,
  );
  db.prepare(
    `INSERT OR IGNORE INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile,schedule_published,
      engine,scorer_version,scheduling_mode,calendar_time_zone,classification)
     VALUES(?,?,? ,?,'full',?,?,1,?,?,'real-time','UTC',?)`,
  ).run(
    id,
    leagueId,
    year,
    seed,
    JSON.stringify(defaultLeagueRules),
    currentSeasonEngine.tuningProfile,
    currentSeasonEngine.engine,
    currentSeasonEngine.scorerVersion,
    leagueClass,
  );
  db.prepare(
    'INSERT OR IGNORE INTO season_divisions(season_id,division_id,name,ordinal) VALUES(?,?,?,1)',
  ).run(id, divisionId, 'Farm Clubs');
  const club = db.prepare('SELECT id,division_id,ordinal,time_zone FROM teams WHERE id=?');
  const insert = db.prepare(
    'INSERT OR IGNORE INTO season_clubs(season_id,division_id,team_id,ordinal,time_zone) VALUES(?,?,?,?,?)',
  );
  for (const teamId of teamIds) {
    const row = club.get(teamId);
    if (row) insert.run(id, row.division_id, teamId, row.ordinal, row.time_zone);
  }
  const season = readSeason(db, leagueId, year);
  if (!season) throw new Error(`Farm period ${id} could not be loaded.`);
  return season;
}

function pairFarmTeams(
  db: DatabaseSync,
  date: string,
  leagueClass: (typeof poolClasses)[number],
  teamIds: readonly string[],
) {
  const placeholders = teamIds.map(() => '?').join(',');
  const history = teamIds.length
    ? db
        .prepare(
          `SELECT team_id AS teamId,games,byes,last_bye AS lastBye FROM farm_pool_team_metrics
           WHERE league_class=? AND team_id IN (${placeholders})`,
        )
        .all(leagueClass, ...teamIds)
    : [];
  const prior = new Map(history.map((row) => [String(row.teamId), row]));
  const metrics = teamIds.map((id) => {
    const row = prior.get(id);
    return {
      id,
      games: Number(row?.games ?? 0),
      byes: Number(row?.byes ?? 0),
      lastBye: String(row?.lastBye ?? ''),
      tie: randomFor(farmRosterPolicy.bootstrapSeed, `pair/${leagueClass}/${id}`)(),
    };
  });
  metrics.sort(
    (a, b) => a.games - b.games || a.byes - b.byes || a.tie - b.tie || a.id.localeCompare(b.id),
  );
  let bye: string | undefined;
  if (metrics.length % 2) {
    const candidates = metrics
      .slice()
      .sort(
        (a, b) =>
          b.games - a.games ||
          a.byes - b.byes ||
          a.lastBye.localeCompare(b.lastBye) ||
          a.tie - b.tie,
      );
    bye = candidates[0].id;
  }
  const remaining = metrics.filter(({ id }) => id !== bye);
  const pairs: { away: string; home: string }[] = [];
  if (remaining.length) {
    const rotation = remaining.slice(1);
    const offset = dayOfYear(date) % Math.max(1, remaining.length - 1);
    const ring = [remaining[0], ...rotation.slice(offset), ...rotation.slice(0, offset)];
    for (let index = 0; index < ring.length / 2; index++) {
      pairs.push({ away: ring[index].id, home: ring[ring.length - index - 1].id });
    }
  }
  return [...pairs, ...(bye ? [{ bye }] : [])];
}

function completeFarmDay(
  db: DatabaseSync,
  date: string,
  now: number,
  outcome: 'played' | 'off-day',
) {
  db.prepare(
    "UPDATE farm_days SET status=?,finished_at=? WHERE local_date=? AND status IN ('preparing','playing')",
  ).run(outcome === 'played' ? 'final' : 'off-day', now, date);
  db.prepare('UPDATE farm_settings SET last_date=?,last_outcome=? WHERE singleton=1').run(
    date,
    outcome,
  );
}

function activateFarmDay(db: DatabaseSync, date: string, now: number, games: number) {
  if (games) {
    db.prepare(
      `INSERT INTO farm_pool_team_metrics(team_id,league_class,games,byes,last_bye)
       SELECT team_id,league_class,sum(bye=0),sum(bye),max(CASE WHEN bye=1 THEN local_date END)
       FROM farm_day_teams WHERE local_date=? GROUP BY team_id,league_class
       ON CONFLICT(team_id,league_class) DO UPDATE SET games=games+excluded.games,
         byes=byes+excluded.byes,last_bye=coalesce(excluded.last_bye,last_bye)`,
    ).run(date);
    db.prepare(
      "UPDATE farm_days SET status='playing' WHERE local_date=? AND status='preparing'",
    ).run(date);
    return;
  }
  completeFarmDay(db, date, now, 'off-day');
}

function dayOfYear(date: string) {
  const year = Number(date.slice(0, 4));
  return (
    Math.floor(
      (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${year}-01-01T00:00:00Z`)) / 86_400_000,
    ) + 1
  );
}

function shiftDate(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
