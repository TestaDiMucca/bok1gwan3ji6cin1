import type { DatabaseSync } from 'node:sqlite';
import type { GamePhase } from '#models/league/league';
import type { PlayerObservation } from './observations.ts';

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
  return db
    .prepare(
      `
    SELECT ${value} AS value,0 AS gap,1 AS sort_rank,s.number AS season_number,
      g.slate AS slate,g.calendar_slot AS calendar_slot,g.id AS game_id
    FROM ${table} o JOIN season_schedule g ON g.id=o.game_id AND g.calendar_season_id=o.season_id
    JOIN seasons s ON s.id=o.season_id
    WHERE s.league_id=? AND o.phase=? AND ${subject}=?
      AND NOT EXISTS (SELECT 1 FROM league_streak_boundaries b
        WHERE b.league_id=s.league_id AND b.phase=g.phase AND b.scope=?
        AND (s.number,g.slate,g.calendar_slot,g.id) <= (b.season_number,b.slate,b.calendar_slot,b.game_id))
    UNION ALL
    SELECT NULL,1,0,s.number,g.slate,g.calendar_slot,g.id
    FROM ${gameTable} tracked JOIN season_schedule g ON g.id=tracked.game_id
    JOIN seasons s ON s.id=g.calendar_season_id
    WHERE s.league_id=? AND g.phase=? AND tracked.${complete}=0 AND ${scope === 'team' ? '0' : '1'}
      AND NOT EXISTS (SELECT 1 FROM league_streak_boundaries b
        WHERE b.league_id=s.league_id AND b.phase=g.phase AND b.scope=?
        AND (s.number,g.slate,g.calendar_slot,g.id) <= (b.season_number,b.slate,b.calendar_slot,b.game_id))
    UNION ALL
    SELECT NULL,1,0,s.number,g.slate,g.calendar_slot,g.id
    FROM season_schedule g JOIN seasons s ON s.id=g.calendar_season_id
    WHERE s.league_id=? AND g.phase=?
      AND NOT EXISTS (SELECT 1 FROM league_game_results r WHERE r.game_id=g.id)
      AND NOT EXISTS (SELECT 1 FROM league_streak_boundaries b
        WHERE b.league_id=s.league_id AND b.phase=g.phase AND b.scope=?
        AND (s.number,g.slate,g.calendar_slot,g.id) <= (b.season_number,b.slate,b.calendar_slot,b.game_id))
      AND EXISTS (
        SELECT 1 FROM ${table} later
        JOIN seasons ls ON ls.id=later.season_id
        JOIN season_schedule lg ON lg.id=later.game_id AND lg.calendar_season_id=later.season_id
        WHERE ls.league_id=s.league_id AND later.phase=g.phase
          AND NOT EXISTS (SELECT 1 FROM league_streak_boundaries b
            WHERE b.league_id=ls.league_id AND b.phase=later.phase AND b.scope=?
            AND (ls.number,lg.slate,lg.calendar_slot,lg.id)
              <= (b.season_number,b.slate,b.calendar_slot,b.game_id))
          AND (ls.number,lg.slate,lg.calendar_slot,lg.id)
            > (s.number,g.slate,g.calendar_slot,g.id))
    ORDER BY season_number,slate,calendar_slot,game_id,sort_rank
  `,
    )
    .all(
      leagueId,
      phase,
      subjectId,
      boundaryScope,
      leagueId,
      phase,
      boundaryScope,
      leagueId,
      phase,
      boundaryScope,
      boundaryScope,
    );
}

/** Counts are limited to finals observed after activation, in the league's scheduled order. */
export function readPlayerStreaks(
  db: DatabaseSync,
  leagueId: string,
  phase: GamePhase,
  playerId: string,
) {
  const hitting = counter();
  const reaching = counter();
  const rows = subjectObservations(db, leagueId, phase, 'batting', playerId);
  let observedGames = 0;
  for (const row of rows) {
    if (row.gap) {
      hitting.apply('?');
      reaching.apply('?');
      continue;
    }
    observedGames++;
    const observation = JSON.parse(String(row.value)) as PlayerObservation;
    if (observation.hitting !== 'neutral')
      hitting.apply(
        observation.hitting === 'hit' ? '+' : observation.hitting === 'break' ? '-' : '?',
      );
    for (const ab of observation.atBats) reaching.apply(ab === '+' || ab === '-' ? ab : '?');
  }
  const state = coverage(db, leagueId, phase, 'batting');
  const hittingStreak = hitting.read();
  const reachingStreak = reaching.read();
  const hittingStatus = metricStatus(state, observedGames, hittingStreak);
  const reachingStatus = metricStatus(state, observedGames, reachingStreak);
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
    reaching: !rows.length
      ? safeStreak(reachingStreak, 'incomplete')
      : pendingStreak(reachingStreak, state),
    hittingStatus,
    reachingStatus,
    observedGames,
    status,
    activation: activation(db, leagueId, phase, 'batting'),
    ...state,
  };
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
    if (row.gap) streak.apply('?');
    else {
      observedGames++;
      for (const action of String(row.value))
        streak.apply(action === '+' || action === '-' ? action : '?');
    }
  }
  const scorelessOuts = streak.read();
  const state = coverage(db, leagueId, phase, 'pitching');
  const status = metricStatus(state, observedGames, scorelessOuts);
  return {
    scorelessOuts: !rows.length
      ? safeStreak(scorelessOuts, 'incomplete')
      : pendingStreak(scorelessOuts, state),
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
