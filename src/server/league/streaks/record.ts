import type { DatabaseSync } from 'node:sqlite';
import type { BattingSide, GameEvent, GameResult, TeamBoxScore } from '#models/game-result';
import { playerObservations } from './observations.ts';
import { pitchingObservations } from './pitching.ts';
import { pitcherChangeCount } from './pitching-plays.ts';
import { recordGameMetrics } from './game-metrics.ts';

type Side = {
  season: string;
  team: string;
  box: TeamBoxScore | undefined;
};

/** Call only from the transaction that inserts the league final. */
export function recordLeagueStreakGame(db: DatabaseSync, gameId: string): boolean {
  if (!db.isTransaction) throw new Error('League streak observations require a transaction.');
  const row = db
    .prepare(
      `
    SELECT g.season_id, g.away_season_id, g.phase, g.away_team_id, g.home_team_id,
           r.counts_stats, r.forfeiting_side, r.box_score, run.cursor, run.snapshot, run.inputs
    FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
    JOIN league_game_runs run ON run.game_id=r.game_id WHERE r.game_id=?
  `,
    )
    .get(gameId);
  if (!row) throw new Error(`Missing final for league streak game ${gameId}.`);
  if (db.prepare('SELECT 1 FROM league_streak_games WHERE game_id=?').get(gameId)) return false;

  const snapshot = JSON.parse(String(row.snapshot)) as { result?: GameResult } | null;
  const boxes = (JSON.parse(String(row.box_score)) ?? {}) as Partial<
    Record<BattingSide, TeamBoxScore>
  >;
  const saved = db
    .prepare('SELECT sequence,event FROM league_game_events WHERE game_id=? ORDER BY sequence')
    .all(gameId);
  const events = saved.map(({ event }) => JSON.parse(String(event)) as unknown).filter(isGameEvent);
  const complete = eventsComplete(saved, events, Number(row.cursor), snapshot?.result);
  const sides: Record<BattingSide, Side> = {
    away: {
      season: String(row.away_season_id ?? row.season_id),
      team: String(row.away_team_id),
      box: boxes.away,
    },
    home: { season: String(row.season_id), team: String(row.home_team_id), box: boxes.home },
  };
  const observations = (['away', 'home'] as const).map((side) => {
    const box = sides[side].box;
    return row.counts_stats && hasBattingBox(box)
      ? playerObservations(
          box,
          events.filter((event) => event.batting === side),
          complete,
        )
      : new Map();
  });
  const battingComplete = !row.counts_stats || battingIsComplete(boxes);
  db.prepare(
    'INSERT INTO league_streak_games(game_id,batting_complete,pitching_evidence) VALUES(?,?,?)',
  ).run(
    gameId,
    Number(battingComplete),
    JSON.stringify(pitchingEvidence(events, complete, String(row.inputs))),
  );
  const insert = db.prepare(`
    INSERT INTO league_streak_observations(game_id,season_id,phase,subject_kind,subject_id,observation)
    VALUES(?,?,?,?,?,?)
  `);
  for (const [index, side] of (['away', 'home'] as const).entries()) {
    const { season, team } = sides[side];
    insert.run(
      gameId,
      season,
      String(row.phase),
      'team',
      team,
      JSON.stringify({
        result: teamResult(side, row.forfeiting_side, boxes),
      }),
    );
    for (const [player, observation] of observations[index])
      insert.run(gameId, season, String(row.phase), 'player', player, JSON.stringify(observation));
    if (row.counts_stats)
      recordGameMetrics(
        db,
        gameId,
        season,
        String(row.phase),
        observations[index],
        sides[side].box,
        startingPitchers(String(row.inputs))?.[side]?.startingPitcher?.id,
      );
  }
  recordPitching(
    db,
    gameId,
    String(row.phase),
    sides,
    events,
    String(row.inputs),
    complete,
    Boolean(row.counts_stats),
  );
  return true;
}

/** Restore pitching observations for finals saved before pitching streak tracking. */
export function backfillLeaguePitchingStreakGame(db: DatabaseSync, gameId: string) {
  if (!db.isTransaction) throw new Error('League streak observations require a transaction.');
  if (db.prepare('SELECT 1 FROM league_pitching_streak_games WHERE game_id=?').get(gameId)) return;
  const row = db
    .prepare(
      `SELECT g.season_id,g.away_season_id,g.phase,g.away_team_id,g.home_team_id,
    r.counts_stats,r.box_score,run.cursor,run.snapshot,run.inputs FROM league_game_results r
    JOIN scheduled_games g ON g.id=r.game_id JOIN league_game_runs run ON run.game_id=r.game_id
    WHERE r.game_id=?`,
    )
    .get(gameId);
  if (!row) return;
  const boxes = JSON.parse(String(row.box_score)) as Partial<Record<BattingSide, TeamBoxScore>>;
  const saved = db
    .prepare('SELECT sequence,event FROM league_game_events WHERE game_id=? ORDER BY sequence')
    .all(gameId);
  const events = saved.map(({ event }) => JSON.parse(String(event)) as unknown).filter(isGameEvent);
  const result = (JSON.parse(String(row.snapshot)) as { result?: GameResult } | null)?.result;
  const sides: Record<BattingSide, Side> = {
    away: {
      season: String(row.away_season_id ?? row.season_id),
      team: String(row.away_team_id),
      box: boxes.away,
    },
    home: { season: String(row.season_id), team: String(row.home_team_id), box: boxes.home },
  };
  recordPitching(
    db,
    gameId,
    String(row.phase),
    sides,
    events,
    String(row.inputs),
    eventsComplete(saved, events, Number(row.cursor), result),
    Boolean(row.counts_stats),
  );
}

function startingPitchers(inputs: string) {
  return (
    JSON.parse(inputs) as {
      fixture?: Partial<Record<BattingSide, { startingPitcher?: { id?: string } }>>;
    } | null
  )?.fixture;
}

function recordPitching(
  db: DatabaseSync,
  gameId: string,
  phase: string,
  sides: Record<BattingSide, Side>,
  events: readonly GameEvent[],
  inputs: string,
  sourceComplete: boolean,
  counts: boolean,
) {
  const fixture = (
    JSON.parse(inputs) as {
      fixture?: {
        rules?: { regulationInnings?: number; automaticRunner?: boolean };
        away?: { startingPitcher?: { id?: string } };
        home?: { startingPitcher?: { id?: string } };
      };
    } | null
  )?.fixture;
  const entries = (['away', 'home'] as const).map((side) =>
    counts
      ? pitchingObservations(
          sides[side].box,
          events.filter((event) => event.batting !== side),
          { ...fixture?.rules, starter: fixture?.[side]?.startingPitcher?.id },
          sourceComplete,
        )
      : { complete: true, coverageComplete: true, pitchers: new Map<string, string>() },
  );
  db.prepare('INSERT INTO league_pitching_streak_games(game_id,complete) VALUES(?,?)').run(
    gameId,
    Number(entries.every((entry) => entry.coverageComplete)),
  );
  const insert = db.prepare(`
    INSERT INTO league_pitching_streak_observations(game_id,season_id,phase,pitcher_id,actions)
    VALUES(?,?,?,?,?)
  `);
  for (const [index, side] of (['away', 'home'] as const).entries())
    for (const [pitcher, actions] of entries[index].pitchers)
      insert.run(gameId, sides[side].season, phase, pitcher, actions);
}

function eventsComplete(
  saved: readonly Record<string, unknown>[],
  events: readonly GameEvent[],
  cursor: number,
  result?: GameResult,
) {
  return (
    saved.length === cursor &&
    events.length === saved.length &&
    saved.every(
      ({ sequence }, index) =>
        Number(sequence) === index + 1 && events[index].sequence === index + 1,
    ) &&
    Array.isArray(result?.plays) &&
    JSON.stringify(events.flatMap(({ play }) => (play ? [play] : []))) ===
      JSON.stringify(result.plays)
  );
}

function isGameEvent(value: unknown): value is GameEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<GameEvent>;
  if (!Number.isInteger(event.sequence) || (event.batting !== 'away' && event.batting !== 'home'))
    return false;
  if (!event.play) return true;
  return (
    typeof event.play.batterId === 'string' &&
    typeof event.play.outcome === 'string' &&
    Array.isArray(event.play.runners)
  );
}

function battingIsComplete(boxes: Partial<Record<BattingSide, TeamBoxScore>>) {
  return hasBattingBox(boxes.away) && hasBattingBox(boxes.home);
}

function hasBattingBox(box: TeamBoxScore | undefined): box is TeamBoxScore {
  return Boolean(
    box &&
    Array.isArray(box.batting) &&
    box.batting.every((line) => line && typeof line.playerId === 'string'),
  );
}

function pitchingEvidence(events: readonly GameEvent[], complete: boolean, inputs: string) {
  const frozen = JSON.parse(inputs) as {
    fixture?: {
      rules?: unknown;
      away?: { startingPitcher?: { id?: string } };
      home?: { startingPitcher?: { id?: string } };
    };
  } | null;
  const fixture = frozen?.fixture;
  const lastPitcher: Partial<Record<BattingSide, string>> = {};
  return {
    status: 'unknown',
    sourceComplete: complete,
    rules: fixture?.rules,
    starters: {
      away: fixture?.away?.startingPitcher?.id,
      home: fixture?.home?.startingPitcher?.id,
    },
    events: events.flatMap((event, index) => {
      const pitcherChanged =
        event.pitcherId !== undefined && lastPitcher[event.batting] !== event.pitcherId;
      if (event.pitcherId) lastPitcher[event.batting] = event.pitcherId;
      if (!pitcherChanged && !hasPitchingAction(event)) return [];
      const {
        sequence,
        inning,
        batting,
        pitcherId,
        substitutions,
        play,
        incident,
        runnerPlay,
        runnerPlays,
        runnerRemovals,
      } = event;
      return [
        {
          sequence,
          inning,
          batting,
          pitcherId,
          substitutions,
          countBefore: pitcherChangeCount(event, events[index + 1]),
          play: play && {
            batterId: play.batterId,
            outcome: play.outcome,
            outsRecorded: play.outsRecorded,
            scoredPlayerIds: play.scoredPlayerIds,
            runners: play.runners,
            actions: play.actions,
            uncaughtThirdStrike: play.uncaughtThirdStrike,
          },
          incident: incident && {
            kind: incident.kind,
            pitcherId: incident.pitcherId,
            batterId: incident.batterId,
            batterReached: incident.batterReached,
            charge: incident.charge,
            actions: incident.actions,
          },
          runnerPlay: runnerPlay && runnerEvidence(runnerPlay),
          runnerPlays: runnerPlays?.map(runnerEvidence),
          runnerRemovals,
        },
      ];
    }),
  };
}

function hasPitchingAction(event: GameEvent): boolean {
  return Boolean(
    event.play ||
    event.type === 'automaticOut' ||
    event.incident ||
    event.runnerPlay ||
    event.runnerPlays?.length ||
    event.substitutions?.length ||
    event.runnerRemovals?.length,
  );
}

function runnerEvidence(play: NonNullable<GameEvent['runnerPlay']>) {
  const { runnerId, from, to, outcome } = play;
  return { runnerId, from, to, outcome };
}

function teamResult(
  side: BattingSide,
  forfeit: unknown,
  boxes: Partial<Record<BattingSide, TeamBoxScore>>,
): 'win' | 'loss' | 'tie' | 'unknown' {
  if (forfeit === 'away' || forfeit === 'home') return side === forfeit ? 'loss' : 'win';
  const own = boxes[side]?.runs;
  const opponent = boxes[side === 'away' ? 'home' : 'away']?.runs;
  if (!Number.isInteger(own) || !Number.isInteger(opponent)) return 'unknown';
  return own! > opponent! ? 'win' : own! < opponent! ? 'loss' : 'tie';
}
