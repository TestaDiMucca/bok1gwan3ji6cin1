import type { DatabaseSync } from 'node:sqlite';
import type { OffseasonSummary } from '#models/offseason';
import { marketPolicy, defaultClubPolicy, type ClubPolicy } from '#data/offseason/market-policy';
import { creditCompletedContracts } from '#server/offseason/finance/ordinals';
import { freezeSeasonFunding } from '#server/offseason/finance/funding';
import { conflict, invalid, object, missing } from '#server/management/errors';
import type { WindowRow, OffseasonWrite } from '#server/offseason/market/models';

export function readOffseason(db: DatabaseSync, seasonId: string): OffseasonSummary | null {
  const row = db
    .prepare('SELECT * FROM offseason_windows WHERE season_id=?')
    .get(seasonId) as unknown as WindowRow | undefined;
  if (!row) return null;
  const clock = db
    .prepare('SELECT active_tick,next_due,paused FROM offseason_clock WHERE id=1')
    .get()!;
  const advancing = Boolean(
    clock.active_tick &&
    db
      .prepare(
        'SELECT 1 FROM offseason_tick_windows WHERE tick_id=? AND season_id=? AND finished=0',
      )
      .get(clock.active_tick, seasonId),
  );
  return {
    seasonId,
    leagueId: row.league_id,
    phase: row.phase,
    round: row.round,
    rounds:
      row.phase === 'renewing'
        ? marketPolicy.renewalRounds
        : row.phase === 'market'
          ? marketPolicy.marketRounds
          : 0,
    paused: Boolean(row.paused),
    worldPaused: Boolean(clock.paused),
    revision: row.revision,
    nextDue: row.next_due,
    blockedReason: row.blocked_reason,
    advancing: !clock.paused && (advancing || Boolean(row.force_round)),
  };
}

export function openOffseason(db: DatabaseSync, seasonId: string, now: number) {
  const season = db
    .prepare(
      `SELECT s.league_id,s.seed FROM seasons s JOIN leagues l ON l.id=s.league_id
    JOIN season_playoffs p ON p.season_id=s.id AND p.champion_team_id IS NOT NULL
    WHERE s.id=? AND l.archived=0 AND NOT EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id AND n.number>s.number AND n.schedule_published=1)`,
    )
    .get(seasonId);
  if (!season || db.prepare('SELECT 1 FROM offseason_windows WHERE season_id=?').get(seasonId))
    return;
  creditCompletedContracts(db, seasonId);
  freezeSeasonFunding(db, seasonId);
  const clock = db.prepare('SELECT next_due FROM offseason_clock WHERE id=1').get()!;
  const hasActive = db
    .prepare("SELECT 1 FROM offseason_windows WHERE phase IN ('renewing','market') LIMIT 1")
    .get();
  const due =
    hasActive && clock.next_due !== null ? Number(clock.next_due) : now + marketPolicy.roundDelayMs;
  db.prepare(
    `INSERT INTO offseason_windows(season_id,league_id,phase,seed,policy_version,next_due)
    VALUES(?,?,'renewing',?,?,?)`,
  ).run(seasonId, season.league_id, season.seed, marketPolicy.version, due);
  db.prepare('UPDATE offseason_clock SET next_due=? WHERE id=1').run(due);
}

export function missingWindows(db: DatabaseSync): string[] {
  return db
    .prepare(
      `SELECT s.id FROM seasons s JOIN leagues l ON l.id=s.league_id
    JOIN season_playoffs p ON p.season_id=s.id AND p.champion_team_id IS NOT NULL
    LEFT JOIN offseason_windows w ON w.season_id=s.id WHERE w.season_id IS NULL AND l.archived=0
    AND NOT EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id AND n.number>s.number AND n.schedule_published=1)
    ORDER BY s.id LIMIT 4`,
    )
    .all()
    .map((row) => String(row.id));
}

export function controlOffseason(
  db: DatabaseSync,
  command: Extract<OffseasonWrite, { kind: 'control' }>,
) {
  const clock = db.prepare('SELECT paused FROM offseason_clock WHERE id=1').get()!;
  if (command.action === 'advance' && clock.paused)
    conflict('Resume the world before advancing the offseason.');
  const window = readOffseason(db, command.seasonId);
  if (!window || !['renewing', 'market'].includes(window.phase))
    conflict('There is no active market to control.');
  if (window.revision !== command.revision) conflict();
  const paused =
    command.action === 'pause' ? 1 : command.action === 'resume' ? 0 : Number(window.paused);
  db.prepare(
    'UPDATE offseason_windows SET paused=?,force_round=?,revision=revision+1,blocked_reason=NULL WHERE season_id=?',
  ).run(paused, Number(command.action === 'advance'), command.seasonId);
}

export function pauseOffseasonWorld(db: DatabaseSync, paused: boolean, now: number) {
  const clock = db
    .prepare('SELECT paused,paused_at,next_due FROM offseason_clock WHERE id=1')
    .get()!;
  if (Boolean(clock.paused) === paused) return;
  const due = clock.next_due === null ? null : Number(clock.next_due);
  if (paused) {
    db.prepare('UPDATE offseason_clock SET paused=1,paused_at=? WHERE id=1').run(now);
    return;
  }
  const next = due === null ? null : now + Math.max(0, due - Number(clock.paused_at ?? now));
  db.prepare('UPDATE offseason_clock SET paused=0,paused_at=NULL,next_due=? WHERE id=1').run(next);
  db.prepare("UPDATE offseason_windows SET next_due=? WHERE phase IN ('renewing','market')").run(
    next,
  );
}

export function clubPolicy(db: DatabaseSync, teamId: string) {
  const row = db
    .prepare('SELECT revision,policy FROM club_market_policies WHERE team_id=?')
    .get(teamId);
  return {
    revision: Number(row?.revision ?? 0),
    policy: row ? (JSON.parse(String(row.policy)) as ClubPolicy) : defaultClubPolicy,
  };
}

export function saveClubPolicy(
  db: DatabaseSync,
  teamId: string,
  revision: number,
  policy: ClubPolicy,
) {
  if (!db.prepare('SELECT 1 FROM teams WHERE id=?').get(teamId)) missing('Club not found.');
  const prior = clubPolicy(db, teamId);
  if (prior.revision !== revision) conflict();
  const roles = object(policy.rolePriorities);
  const normalized: ClubPolicy = {
    spendingAggressiveness: policy.spendingAggressiveness,
    continuity: policy.continuity,
    battingPriority: policy.battingPriority,
    pitchingPriority: policy.pitchingPriority,
    defensePriority: policy.defensePriority,
    willingnessToChange: policy.willingnessToChange,
    rolePriorities: {
      lineup: roles.lineup as number,
      bench: roles.bench as number,
      rotation: roles.rotation as number,
      bullpen: roles.bullpen as number,
    },
  };
  const values = [
    normalized.spendingAggressiveness,
    normalized.continuity,
    normalized.battingPriority,
    normalized.pitchingPriority,
    normalized.defensePriority,
    normalized.willingnessToChange,
    ...Object.values(normalized.rolePriorities),
  ];
  if (values.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1))
    invalid('Use policy weights between zero and one.');
  db.prepare(
    `INSERT INTO club_market_policies(team_id,revision,policy) VALUES(?,?,?)
    ON CONFLICT(team_id) DO UPDATE SET revision=excluded.revision,policy=excluded.policy`,
  ).run(teamId, revision + 1, JSON.stringify(normalized));
  db.prepare('UPDATE teams SET revision=revision+1 WHERE id=?').run(teamId);
}
