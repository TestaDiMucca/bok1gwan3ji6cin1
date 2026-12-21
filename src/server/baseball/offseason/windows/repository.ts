import type { DatabaseSync } from 'node:sqlite';
import type { OffseasonSummary } from '#models/offseason';
import { marketPolicy, defaultClubPolicy, type ClubPolicy } from '#data/offseason/market-policy';
import { creditCompletedContracts } from '#server/baseball/offseason/finance/ordinals';
import { freezeSeasonFunding } from '#server/baseball/offseason/finance/funding';
import { conflict, invalid, object, missing } from '#server/application/management/errors';
import type { WindowRow, OffseasonWrite } from '#server/baseball/offseason/market/models';
import type { FrontOfficePolicyRecord } from '#models/front-office';
import {
  generateFrontOfficeQuirks,
  validateFrontOfficeQuirks,
} from '#server/baseball/offseason/front-office/generation';
import { composeFrontOfficePolicy } from '#server/baseball/offseason/front-office/policy';
import { frontOfficePolicy } from '#data/offseason/front-office-policy';
import { completeAwards } from '#server/baseball/awards/season';
import { recordSeasonStats } from '#server/baseball/records/season';
import { inTransaction } from '#server/infrastructure/storage/database';
import { developPlayers } from '#server/baseball/player-development/repository';
import {
  evaluatePresident,
  closeFundingDecisions,
} from '#server/baseball/league/governance/proposals';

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

export function openOffseason(db: DatabaseSync, seasonId: string, now: number): void {
  if (!db.isTransaction) return inTransaction(db, () => openOffseason(db, seasonId, now));
  const season = db
    .prepare(
      `SELECT s.league_id,s.seed,s.number,l.competition_kind FROM seasons s JOIN leagues l ON l.id=s.league_id
    JOIN season_playoffs p ON p.season_id=s.id AND p.champion_team_id IS NOT NULL
    WHERE s.id=? AND l.archived=0 AND NOT EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id AND n.number>s.number AND n.schedule_published=1)`,
    )
    .get(seasonId);
  if (!season || db.prepare('SELECT 1 FROM offseason_windows WHERE season_id=?').get(seasonId))
    return;
  creditCompletedContracts(db, seasonId);
  recordSeasonStats(db, seasonId);
  if (season.competition_kind === 'ordinary' && !completeAwards(db, seasonId, now)) return;
  if (season.competition_kind === 'ordinary') developPlayers(db, seasonId, now);
  if (season.competition_kind === 'ordinary')
    evaluatePresident(db, String(season.league_id), seasonId, now);
  freezeSeasonFunding(db, seasonId, (teamId) => frontOfficePolicyRecord(db, teamId).quirks, now);
  if (season.competition_kind === 'ordinary')
    closeFundingDecisions(db, String(season.league_id), Number(season.number) + 1);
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
    LEFT JOIN offseason_windows w ON w.season_id=s.id
    LEFT JOIN award_runs a ON a.season_id=s.id
    WHERE w.season_id IS NULL AND l.archived=0 AND coalesce(a.status,'pending')<>'blocked'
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
  if (
    !window ||
    (!['renewing', 'market'].includes(window.phase) &&
      !(command.action === 'retry' && window.phase === 'repair'))
  )
    conflict('There is no active offseason work to control.');
  if (window.revision !== command.revision) conflict();
  if (
    command.action === 'advance' &&
    window.phase === 'renewing' &&
    window.round >= marketPolicy.renewalRounds
  )
    conflict('Finish pending contract expirations before advancing the market.');
  if (command.action === 'retry') {
    if (window.phase !== 'repair' || !window.blockedReason)
      conflict('Roster repair is not blocked.');
    if (clock.paused || window.paused) conflict('Resume the world before retrying roster repair.');
    db.prepare(
      "UPDATE offseason_windows SET blocked_reason=NULL,revision=revision+1 WHERE season_id=? AND phase='repair'",
    ).run(command.seasonId);
    return;
  }
  if (window.phase === 'repair') conflict('Use retry to resume blocked roster repair.');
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
  db.prepare(
    "UPDATE offseason_windows SET next_due=? WHERE phase='market' OR (phase='renewing' AND round<3)",
  ).run(next);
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

export function frontOfficePolicyRecord(db: DatabaseSync, teamId: string): FrontOfficePolicyRecord {
  const row = db
    .prepare('SELECT revision,seed,quirks FROM club_front_office_policies WHERE team_id=?')
    .get(teamId);
  if (!row)
    return {
      revision: 0,
      seed: frontOfficePolicy.seed,
      quirks: generateFrontOfficeQuirks(frontOfficePolicy.seed, teamId),
    };
  return {
    revision: Number(row.revision),
    seed: Number(row.seed),
    quirks: validateFrontOfficeQuirks(JSON.parse(String(row.quirks))),
  };
}

export function ensureFrontOfficePolicyRecord(db: DatabaseSync, teamId: string) {
  const generated = frontOfficePolicyRecord(db, teamId);
  db.prepare(
    `INSERT INTO club_front_office_policies(team_id,revision,seed,policy_version,quirks)
     VALUES(?,0,?,?,?) ON CONFLICT(team_id) DO NOTHING`,
  ).run(teamId, generated.seed, frontOfficePolicy.version, JSON.stringify(generated.quirks));
  return frontOfficePolicyRecord(db, teamId);
}

export function readFrontOfficePolicy(db: DatabaseSync, teamId: string) {
  const base = clubPolicy(db, teamId).policy;
  const record = frontOfficePolicyRecord(db, teamId);
  return { ...record, effective: composeFrontOfficePolicy(base, record.quirks) };
}

export function saveFrontOfficePolicy(
  db: DatabaseSync,
  teamId: string,
  revision: number,
  input: unknown,
) {
  if (!db.prepare('SELECT 1 FROM teams WHERE id=?').get(teamId)) missing('Club not found.');
  const current = ensureFrontOfficePolicyRecord(db, teamId);
  if (current.revision !== revision) conflict();
  let quirks;
  try {
    quirks = validateFrontOfficeQuirks(input);
  } catch (error) {
    invalid(error instanceof Error ? error.message : 'Choose valid front-office quirks.');
  }
  db.prepare(
    'UPDATE club_front_office_policies SET revision=?,quirks=? WHERE team_id=? AND revision=?',
  ).run(revision + 1, JSON.stringify(quirks), teamId, revision);
  return readFrontOfficePolicy(db, teamId);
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
