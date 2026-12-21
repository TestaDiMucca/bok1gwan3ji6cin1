import type { DatabaseSync } from 'node:sqlite';
import type { GamePhase } from '#models/league/league';
import type { PlayerObservation } from './observations.ts';
import { gameMetricRows, type GameMetric } from './game-metrics.ts';
import { splitRecordScope, type RecordScope } from '#server/baseball/records/scope';
import type { LeagueEcosystem } from '#models/league/ecosystem';
import type { RecordTier } from '#models/records';

export interface Streak {
  /** Null means an earlier unknown observation could change this value. */
  readonly current: number | null;
  readonly allTime: number | null;
  /** A lower bound based only on known consecutive observations. */
  readonly observedMax: number | null;
}

function counter() {
  let current: number | null = 0;
  let max = 0;
  let lower = 0;
  let complete = true;
  return {
    apply(value: '+' | '-' | '?') {
      if (value === '-') {
        current = 0;
        lower = 0;
      } else if (value === '?') {
        current = null;
        lower = 0;
        complete = false;
      } else {
        if (current !== null) current++;
        lower++;
        max = Math.max(max, lower);
      }
    },
    read(): Streak {
      return { current, allTime: complete ? max : null, observedMax: max };
    },
  };
}

function subjectObservations(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  scope: 'batting' | 'pitching' | 'team',
  subjectId: string,
  historical = false,
  ecosystem?: LeagueEcosystem,
  tier?: RecordTier,
) {
  const batting = scope !== 'pitching';
  const boundaryScope = batting ? 'batting' : 'pitching';
  const table = batting ? 'league_streak_observations' : 'league_pitching_streak_observations';
  const value = batting ? 'o.observation' : 'o.actions';
  const subject = batting
    ? `o.subject_kind='${scope === 'team' ? 'team' : 'player'}' AND o.subject_id`
    : 'o.pitcher_id';
  const gameTable = batting ? 'league_streak_games' : 'league_pitching_streak_games';
  const complete = batting ? 'batting_complete' : 'complete';
  const ecosystemFilter = `${ecosystem ? ` AND s.ecosystem='${ecosystem}'` : ''}${tier ? ` AND s.classification='${tier}'` : ''}`;
  return db
    .prepare(
      `
    SELECT ${value} AS value,0 AS gap,1 AS sort_rank,s.number AS season_number,
      g.slate AS slate,g.calendar_slot AS calendar_slot,g.id AS game_id
    FROM ${table} o JOIN season_schedule g ON g.id=o.game_id AND g.calendar_season_id=o.season_id
    JOIN seasons s ON s.id=o.season_id
    WHERE s.league_id=$league AND o.phase=$phase AND ${subject}=$subject ${ecosystemFilter}
      AND ($historical OR NOT EXISTS (SELECT 1 FROM league_streak_boundaries b
        WHERE b.league_id=s.league_id AND b.phase=g.phase AND b.scope=$scope
        AND (s.number,g.slate,g.calendar_slot,g.id) <= (b.season_number,b.slate,b.calendar_slot,b.game_id)))
    UNION ALL
    SELECT NULL,1,0,s.number,g.slate,g.calendar_slot,g.id
    FROM ${gameTable} tracked JOIN season_schedule g ON g.id=tracked.game_id
    JOIN seasons s ON s.id=g.calendar_season_id
    WHERE s.league_id=$league AND g.phase=$phase AND tracked.${complete}=0 ${ecosystemFilter} AND ${scope === 'team' ? '0' : '1'}
      AND ($historical OR NOT EXISTS (SELECT 1 FROM league_streak_boundaries b
        WHERE b.league_id=s.league_id AND b.phase=g.phase AND b.scope=$scope
        AND (s.number,g.slate,g.calendar_slot,g.id) <= (b.season_number,b.slate,b.calendar_slot,b.game_id)))
    UNION ALL
    SELECT NULL,1,0,s.number,g.slate,g.calendar_slot,g.id
    FROM season_schedule g JOIN seasons s ON s.id=g.calendar_season_id
    WHERE s.league_id=$league AND g.phase=$phase ${ecosystemFilter}
      AND CASE WHEN $historical THEN NOT EXISTS (SELECT 1 FROM league_streak_games r WHERE r.game_id=g.id)
        ELSE NOT EXISTS (SELECT 1 FROM league_game_results r WHERE r.game_id=g.id) END
      ${
        historical
          ? scope === 'team'
            ? 'AND $subject IN (g.home_team_id,g.away_team_id)'
            : `AND EXISTS (
        SELECT 1 FROM stats_player_totals p WHERE p.season_id=s.id AND p.phase=g.phase AND p.player_id=$subject
          AND p.team_id IN (g.home_team_id,g.away_team_id))`
          : ''
      }
      AND ($historical OR NOT EXISTS (SELECT 1 FROM league_streak_boundaries b
        WHERE b.league_id=s.league_id AND b.phase=g.phase AND b.scope=$scope
        AND (s.number,g.slate,g.calendar_slot,g.id) <= (b.season_number,b.slate,b.calendar_slot,b.game_id)))
      AND EXISTS (
        SELECT 1 FROM ${table} later
        JOIN seasons ls ON ls.id=later.season_id
        JOIN season_schedule lg ON lg.id=later.game_id AND lg.calendar_season_id=later.season_id
        WHERE ls.league_id=s.league_id AND later.phase=g.phase
          ${ecosystem ? `AND ls.ecosystem='${ecosystem}'` : ''}
          ${tier ? `AND ls.classification='${tier}'` : ''}
          ${
            historical
              ? scope === 'pitching'
                ? 'AND later.pitcher_id=$subject'
                : `AND later.subject_kind='${scope === 'team' ? 'team' : 'player'}' AND later.subject_id=$subject`
              : ''
          }
          AND ($historical OR NOT EXISTS (SELECT 1 FROM league_streak_boundaries b
            WHERE b.league_id=ls.league_id AND b.phase=later.phase AND b.scope=$scope
            AND (ls.number,lg.slate,lg.calendar_slot,lg.id)
              <= (b.season_number,b.slate,b.calendar_slot,b.game_id)))
          AND (ls.number,lg.slate,lg.calendar_slot,lg.id)
            > (s.number,g.slate,g.calendar_slot,g.id))
    ORDER BY season_number,slate,calendar_slot,game_id,sort_rank
  `,
    )
    .all({
      $league: leagueId,
      $phase: phase,
      $subject: subjectId,
      $scope: boundaryScope,
      $historical: Number(historical),
    });
}

/** Read observed record streaks, including saved observations from before streak activation. */
export function readRecordStreaks(
  db: DatabaseSync,
  league: string,
  phase: GamePhase,
  id: string,
  team: boolean,
  tier: RecordScope,
) {
  const scope = splitRecordScope(tier);
  const leagues = team
    ? [league]
    : db
        .prepare(
          `SELECT DISTINCT s.league_id FROM stats_player_totals p
    JOIN seasons s ON s.id=p.season_id JOIN leagues l ON l.id=s.league_id
    WHERE p.player_id=? AND p.phase=? AND s.classification=? AND s.ecosystem=? AND l.competition_kind='ordinary'`,
        )
        .all(id, phase, scope.tier, scope.ecosystem)
        .map((row) => String(row.league_id));
  const counts = new Map<string, ReturnType<typeof counter>>();
  function apply(kind: string, action: '+' | '-' | '?') {
    const count = counts.get(kind) ?? counter();
    counts.set(kind, count);
    count.apply(action);
  }
  for (const row of recordObservations(
    db,
    leagues,
    phase,
    team ? 'team' : 'batting',
    id,
    scope.ecosystem,
    scope.tier,
  )) {
    const observation = row.gap ? undefined : JSON.parse(String(row.value));
    if (team) applyTeamRecord(apply, observation?.result);
    else applyBattingRecord(apply, observation?.hitting);
  }
  if (!team) {
    for (const metric of ['reaching', 'quality'] as const)
      for (const row of recordMetrics(db, leagues, phase, id, metric, scope.ecosystem, scope.tier))
        if (row.result !== '0')
          apply(
            metric === 'reaching' ? 'reachingStreak' : 'qualityStreak',
            row.result === '+' ? '+' : row.result === '-' ? '-' : '?',
          );
    for (const row of recordObservations(
      db,
      leagues,
      phase,
      'pitching',
      id,
      scope.ecosystem,
      scope.tier,
    ))
      for (const action of row.gap ? '?' : String(row.value))
        apply('scorelessStreak', action === '+' || action === '-' ? action : '?');
  }
  return new Map([...counts].map(([kind, count]) => [kind, count.read().observedMax ?? 0]));
}

function recordObservations(
  db: DatabaseSync,
  leagues: string[],
  phase: GamePhase,
  scope: 'team' | 'batting' | 'pitching',
  id: string,
  ecosystem: LeagueEcosystem,
  tier: RecordTier,
) {
  const rows = leagues.flatMap((league) =>
    subjectObservations(db, league, phase, scope, id, true, ecosystem, tier),
  );
  return orderRecordRows(db, rows, leagues.length, 'season_number', 'game_id');
}

function recordMetrics(
  db: DatabaseSync,
  leagues: string[],
  phase: GamePhase,
  id: string,
  metric: GameMetric,
  ecosystem: LeagueEcosystem,
  tier: RecordTier,
) {
  const rows = leagues.flatMap((league) =>
    gameMetricRows(db, league, phase, id, metric, true, ecosystem, tier),
  );
  return orderRecordRows(db, rows, leagues.length, 'number', 'id');
}

/** Use game times to order transfers between leagues when all times are available. */
function orderRecordRows(
  db: DatabaseSync,
  rows: Record<string, unknown>[],
  leagues: number,
  number: string,
  id: string,
) {
  const times = new Map<string, number>();
  if (leagues > 1) {
    const ids = JSON.stringify([...new Set(rows.map((row) => String(row[id])))]);
    for (const row of db
      .prepare(
        `SELECT g.id,coalesce(g.scheduled_at,r.completed_at) AS time
      FROM scheduled_games g LEFT JOIN league_game_results r ON r.game_id=g.id
      WHERE g.id IN (SELECT value FROM json_each(?))`,
      )
      .all(ids))
      if (row.time !== null) times.set(String(row.id), Number(row.time));
  }
  const completeTimes = leagues > 1 && rows.every((row) => times.has(String(row[id])));
  return rows.sort((a, b) =>
    completeTimes
      ? times.get(String(a[id]))! - times.get(String(b[id]))! ||
        compareRecordOrder(a, b, number, id)
      : compareRecordOrder(a, b, number, id),
  );
}

function compareRecordOrder(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  number: string,
  id: string,
) {
  return (
    Number(a[number]) - Number(b[number]) ||
    Number(a.slate) - Number(b.slate) ||
    Number(a.calendar_slot) - Number(b.calendar_slot) ||
    String(a[id]).localeCompare(String(b[id])) ||
    Number(b.gap) - Number(a.gap)
  );
}

type RecordAction = (kind: string, action: '+' | '-' | '?') => void;

function applyTeamRecord(apply: RecordAction, result?: string) {
  apply('winStreak', result === 'win' ? '+' : result === 'loss' || result === 'tie' ? '-' : '?');
  apply('lossStreak', result === 'loss' ? '+' : result === 'win' || result === 'tie' ? '-' : '?');
}

function applyBattingRecord(apply: RecordAction, result?: string) {
  if (result !== 'neutral')
    apply('hittingStreak', result === 'hit' ? '+' : result === 'break' ? '-' : '?');
}

/** Counts are limited to finals observed after activation, in the league's scheduled order. */
export function readPlayerStreaks(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  playerId: string,
) {
  const hitting = counter();
  const reaching = readGameMetricStreak(db, leagueId, phase, playerId, 'reaching');
  const rows = subjectObservations(db, leagueId, phase, 'batting', playerId);
  let observedGames = 0;
  for (const row of rows) {
    if (row.gap) {
      hitting.apply('?');
      continue;
    }
    observedGames++;
    const observation = JSON.parse(String(row.value)) as PlayerObservation;
    applyHittingObservation(hitting, observation.hitting);
  }
  const state = coverage(db, leagueId, phase, 'batting');
  const hittingStreak = hitting.read();
  const reachingStreak = reaching.streak;
  const hittingStatus = metricStatus(state, observedGames, hittingStreak);
  const reachingStatus = reaching.status;
  const status =
    hittingStatus === 'pending' || reachingStatus === 'pending'
      ? 'pending'
      : hittingStatus === 'incomplete' || reachingStatus === 'incomplete'
        ? 'incomplete'
        : hittingStatus;
  return {
    hitting: !rows.length
      ? safeStreak(hittingStreak, 'incomplete')
      : pendingStreak(hittingStreak, state),
    reaching: reachingStreak,
    hittingStatus,
    reachingStatus,
    observedGames,
    status,
    activation: activation(db, leagueId, phase, 'batting'),
    ...state,
  };
}

/** The current hitting count uses the same observations and gaps as the player profile. */
export function readCurrentHittingStreak(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  playerId: string,
): number | null {
  const hitting = counter();
  const rows = subjectObservations(db, leagueId, phase, 'batting', playerId);
  for (const row of rows) {
    if (row.gap) {
      hitting.apply('?');
      continue;
    }
    const { hitting: observation } = JSON.parse(String(row.value)) as PlayerObservation;
    applyHittingObservation(hitting, observation);
  }
  return rows.length ? hitting.read().current : null;
}

export function readCurrentReachingStreak(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  playerId: string,
): number | null {
  return readGameMetricStreak(db, leagueId, phase, playerId, 'reaching').streak.current;
}

export function readCurrentQualityStarts(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  playerId: string,
) {
  return readGameMetricStreak(db, leagueId, phase, playerId, 'quality').streak.current;
}

function readGameMetricStreak(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  playerId: string,
  metric: GameMetric,
) {
  const rows = gameMetricRows(db, leagueId, phase, playerId, metric);
  const count = counter();
  for (const row of rows)
    if (row.result !== '0') count.apply(row.result === '+' ? '+' : row.result === '-' ? '-' : '?');
  const streak = count.read();
  const status = rows.some((row) => row.gap === 1)
    ? 'pending'
    : streak.allTime === null
      ? 'incomplete'
      : rows.length
        ? 'complete'
        : 'no-observations';
  return { streak: rows.length ? streak : safeStreak(streak, status), status };
}

export function readCurrentScorelessOuts(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  playerId: string,
): number | null {
  const streak = counter();
  const rows = subjectObservations(db, leagueId, phase, 'pitching', playerId);
  for (const row of rows) applyPitchingObservation(streak, row);
  return rows.length ? streak.read().current : null;
}

function applyPitchingObservation(
  streak: ReturnType<typeof counter>,
  row: Record<string, unknown>,
) {
  if (row.gap) streak.apply('?');
  else
    for (const action of String(row.value))
      streak.apply(action === '+' || action === '-' ? action : '?');
}

function applyHittingObservation(
  hitting: ReturnType<typeof counter>,
  observation: PlayerObservation['hitting'],
) {
  if (observation !== 'neutral')
    hitting.apply(observation === 'hit' ? '+' : observation === 'break' ? '-' : '?');
}

function metricStatus(
  state: { pendingEarlierGames: number; incompleteGames: number },
  count: number,
  streak: Streak,
) {
  if (state.pendingEarlierGames) return 'pending';
  if (state.incompleteGames || streak.allTime === null) return 'incomplete';
  return count ? 'complete' : 'no-observations';
}

export function readTeamStreaks(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  teamId: string,
) {
  const wins = counter();
  const losses = counter();
  const rows = subjectObservations(db, leagueId, phase, 'team', teamId);
  let observedGames = 0;
  for (const row of rows) {
    if (row.gap) {
      wins.apply('?');
      losses.apply('?');
      continue;
    }
    observedGames++;
    const { result } = JSON.parse(String(row.value)) as { result: string };
    wins.apply(result === 'win' ? '+' : result === 'loss' || result === 'tie' ? '-' : '?');
    losses.apply(result === 'loss' ? '+' : result === 'win' || result === 'tie' ? '-' : '?');
  }
  const state = coverage(db, leagueId, phase, 'batting');
  const winStreak = wins.read();
  const lossStreak = losses.read();
  const status = state.pendingEarlierGames
    ? 'pending'
    : winStreak.allTime === null || lossStreak.allTime === null
      ? 'incomplete'
      : observedGames
        ? 'complete'
        : 'no-observations';
  return {
    wins: rows.length ? pendingStreak(winStreak, state) : safeStreak(winStreak, status),
    losses: rows.length ? pendingStreak(lossStreak, state) : safeStreak(lossStreak, status),
    observedGames,
    status,
    activation: activation(db, leagueId, phase, 'batting'),
    ...state,
  };
}

/** Values are outs, so three units equal one inning. */
export function readPitcherStreaks(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  pitcherId: string,
) {
  const rows = subjectObservations(db, leagueId, phase, 'pitching', pitcherId);
  const streak = counter();
  let observedGames = 0;
  for (const row of rows) {
    if (!row.gap) observedGames++;
    applyPitchingObservation(streak, row);
  }
  const scorelessOuts = streak.read();
  const state = coverage(db, leagueId, phase, 'pitching');
  const status = metricStatus(state, observedGames, scorelessOuts);
  return {
    scorelessOuts: !rows.length
      ? safeStreak(scorelessOuts, 'incomplete')
      : pendingStreak(scorelessOuts, state),
    qualityStarts: readGameMetricStreak(db, leagueId, phase, pitcherId, 'quality').streak,
    status,
    observedGames,
    activation: activation(db, leagueId, phase, 'pitching'),
    ...state,
  };
}

function activation(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  scope: 'batting' | 'pitching',
) {
  const boundary = db
    .prepare(
      `
    SELECT season_number AS seasonNumber,slate,calendar_slot AS calendarSlot,game_id AS gameId
    FROM league_streak_boundaries WHERE league_id=? AND phase=? AND scope=?
  `,
    )
    .get(leagueId, phase, scope);
  return boundary
    ? { kind: 'after-game' as const, ...boundary }
    : { kind: 'schedule-start' as const };
}

function safeStreak(streak: Streak, status: string): Streak {
  return status === 'complete' ? streak : { current: null, allTime: null, observedMax: null };
}

function pendingStreak(streak: Streak, state: { pendingEarlierGames: number }): Streak {
  return state.pendingEarlierGames ? { ...streak, observedMax: null } : streak;
}

function coverage(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  scope: 'batting' | 'pitching',
) {
  const gameTable = scope === 'batting' ? 'league_streak_games' : 'league_pitching_streak_games';
  const completeColumn = scope === 'batting' ? 'batting_complete' : 'complete';
  const observationTable =
    scope === 'batting' ? 'league_streak_observations' : 'league_pitching_streak_observations';
  const incompleteGames = Number(
    db
      .prepare(
        `
    SELECT count(*) AS n FROM ${gameTable} tracked
    JOIN season_schedule g ON g.id=tracked.game_id
    JOIN seasons s ON s.id=g.calendar_season_id
    WHERE s.league_id=? AND g.phase=? AND tracked.${completeColumn}=0
      AND NOT EXISTS (SELECT 1 FROM league_streak_boundaries b
        WHERE b.league_id=s.league_id AND b.phase=g.phase AND b.scope=?
        AND (s.number,g.slate,g.calendar_slot,g.id) <= (b.season_number,b.slate,b.calendar_slot,b.game_id))
  `,
      )
      .get(leagueId, phase, scope)?.n,
  );
  // Use league-wide gaps: a player can move clubs before an unresolved game is final.
  const pendingEarlierGames = Number(
    db
      .prepare(
        `
    SELECT count(*) AS n FROM season_schedule earlier
    JOIN seasons s ON s.id=earlier.calendar_season_id
    WHERE s.league_id=? AND earlier.phase=?
      AND NOT EXISTS (SELECT 1 FROM league_streak_boundaries b
        WHERE b.league_id=s.league_id AND b.phase=earlier.phase AND b.scope=?
        AND (s.number,earlier.slate,earlier.calendar_slot,earlier.id) <= (b.season_number,b.slate,b.calendar_slot,b.game_id))
      AND NOT EXISTS (SELECT 1 FROM league_game_results r WHERE r.game_id=earlier.id)
      AND EXISTS (
        SELECT 1 FROM ${observationTable} later
        JOIN seasons ls ON ls.id=later.season_id
        JOIN scheduled_games lg ON lg.id=later.game_id
        WHERE ls.league_id=s.league_id AND later.phase=earlier.phase
          AND NOT EXISTS (SELECT 1 FROM league_streak_boundaries b
            WHERE b.league_id=ls.league_id AND b.phase=later.phase AND b.scope=?
            AND (ls.number,lg.slate,CASE WHEN lg.season_id=later.season_id THEN lg.slot ELSE lg.away_slot END,lg.id)
              <= (b.season_number,b.slate,b.calendar_slot,b.game_id))
          AND (ls.number,lg.slate,
               CASE WHEN lg.season_id=later.season_id THEN lg.slot ELSE lg.away_slot END,lg.id)
            > (s.number,earlier.slate,earlier.calendar_slot,earlier.id)
      )
  `,
      )
      .get(leagueId, phase, scope, scope)?.n,
  );
  return { incompleteGames, pendingEarlierGames };
}
