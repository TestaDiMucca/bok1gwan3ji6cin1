import { recordParkEvidence, backfillParkEvidence } from '../public/park-evidence.ts';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { ExhibitionFixture } from '#models/exhibition';
import { minimumNoHitterOuts } from '#models/league/playing-rules';
import type {
  BattingSide,
  GameResult,
  NotableGameTracking,
  NotablePlay,
  PitchingDecisions,
  TeamBoxScore,
} from '#models/game-result';
import { inTransaction } from '#server/infrastructure/storage/database';
import { playerSummary, teamSummary, type CreditContext } from './credits.ts';
import { participation } from './participation.ts';
import { readPositionEvents } from './position-events.ts';
import { individualPitchingMilestones } from '#helpers/statistics/pitching-milestones';
import { refreshTeamForm } from '#server/baseball/league/stats/team-form';
import { grandSlamCounts } from './grand-slams.ts';
import { rollupFielding } from './fielding.ts';
import { rollupOpposition } from './opposition.ts';
import {
  addMetrics,
  emptySummary,
  mergeSummary,
  type MetricCounts,
  type SummaryPayload,
} from './summary-model.ts';

/** Run after final insertion, inside the caller's SQLite writer transaction. */
export function rollupGame(db: DatabaseSync, gameId: string): boolean {
  if (!db.isTransaction) throw new Error('Statistics rollups require a transaction.');
  const row = db
    .prepare(
      `SELECT g.season_id,g.away_season_id,g.phase,g.away_team_id,g.home_team_id,l.competition_kind,
    r.box_score,r.home_runs_by_batter,r.pitching_decisions,r.counts_stats,r.forfeiting_side,r.completed_at,run.inputs,run.snapshot
    FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
    JOIN league_game_runs run ON run.game_id=r.game_id JOIN seasons s ON s.id=g.season_id
    JOIN leagues l ON l.id=s.league_id WHERE r.game_id=?`,
    )
    .get(gameId);
  if (!row) return false;
  if (
    !db.prepare('INSERT INTO stats_receipts(game_id) VALUES(?) ON CONFLICT DO NOTHING').run(gameId)
      .changes
  )
    return false;
  if (row.counts_stats) writeGame(db, row, gameId);
  if (row.counts_stats && row.competition_kind === 'ordinary')
    rollupOpposition(
      db,
      gameId,
      String(row.inputs ?? ''),
      String(row.snapshot ?? ''),
      {
        away: String(row.away_season_id ?? row.season_id),
        home: String(row.season_id),
      },
      Number(row.completed_at),
    );
  rollupFielding(db, gameId);
  recordParkEvidence(db, gameId);
  if (row.phase === 'regular' && row.competition_kind === 'ordinary') {
    refreshTeamForm(db, String(row.away_season_id ?? row.season_id), String(row.away_team_id));
    refreshTeamForm(db, String(row.season_id), String(row.home_team_id));
  }
  db.prepare(
    'UPDATE stats_progress SET revision=revision+1,ordinary_revision=ordinary_revision+? WHERE singleton=1',
  ).run(Number(row.competition_kind === 'ordinary'));
  return true;
}

export function rollupPitchingMilestones(
  db: DatabaseSync,
  gameId: string,
  tracking?: NotableGameTracking,
): boolean {
  if (!db.isTransaction) throw new Error('Statistics rollups require a transaction.');
  const row = db
    .prepare(
      `SELECT g.season_id,g.away_season_id,g.phase,g.away_team_id,g.home_team_id,l.competition_kind,
    r.box_score,r.counts_stats,run.inputs,run.snapshot
    FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
    JOIN league_game_runs run ON run.game_id=r.game_id JOIN seasons s ON s.id=g.season_id
    JOIN leagues l ON l.id=s.league_id WHERE r.game_id=?`,
    )
    .get(gameId);
  if (!row) return false;
  if (
    !db
      .prepare(
        'INSERT INTO stats_pitching_milestone_receipts(game_id) VALUES(?) ON CONFLICT DO NOTHING',
      )
      .run(gameId).changes
  )
    return false;
  if (row.counts_stats) {
    const frozen = JSON.parse(String(row.inputs)) as { fixture: ExhibitionFixture };
    const boxes = JSON.parse(String(row.box_score)) as { away: TeamBoxScore; home: TeamBoxScore };
    const result = (JSON.parse(String(row.snapshot)) as { result?: GameResult }).result;
    const savedTracking = tracking ?? readNotableTracking(db, gameId);
    for (const side of ['away', 'home'] as const) {
      const opponentSide = side === 'away' ? 'home' : 'away';
      rollupSidePitchingMilestones(db, {
        side,
        team: boxes[side],
        opponent: boxes[opponentSide],
        playerIds: boxes[side].pitchingAppearances?.map(({ playerId }) => playerId) ?? [
          frozen.fixture[side].startingPitcher.id,
        ],
        keys: [
          String(side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id),
          String(row.phase),
          String(side === 'away' ? row.away_team_id : row.home_team_id),
        ],
        result,
        tracking: savedTracking,
        regulationInnings: frozen.fixture.rules.regulationInnings,
      });
    }
  }
  db.prepare(
    'UPDATE stats_progress SET revision=revision+1,ordinary_revision=ordinary_revision+? WHERE singleton=1',
  ).run(Number(row.competition_kind === 'ordinary'));
  return true;
}

interface MilestoneContext {
  completeGame: ReturnType<typeof individualPitchingMilestones>;
  tracking?: NotableGameTracking;
  side: BattingSide;
  forfeited: boolean;
  regulationInnings: number;
}

function rollupSidePitchingMilestones(
  db: DatabaseSync,
  input: {
    side: BattingSide;
    team: TeamBoxScore;
    opponent: TeamBoxScore;
    playerIds: readonly string[];
    keys: readonly string[];
    result?: GameResult;
    tracking?: NotableGameTracking;
    regulationInnings: number;
  },
) {
  const context: MilestoneContext = {
    completeGame: individualPitchingMilestones(input.team, input.opponent, input.result?.forfeit),
    tracking: input.tracking,
    side: input.side,
    forfeited: Boolean(input.result?.forfeit || input.tracking?.status === 'forfeit'),
    regulationInnings: input.regulationInnings,
  };
  for (const playerId of input.playerIds)
    rollupPlayerMilestones(db, input.team, input.opponent, playerId, input.keys, context);
  updateMilestoneSummary(
    db,
    'stats_team_totals',
    input.keys,
    teamMilestoneMetrics(input.team, input.opponent, context),
  );
}

function rollupPlayerMilestones(
  db: DatabaseSync,
  team: TeamBoxScore,
  opponent: TeamBoxScore,
  playerId: string,
  keys: readonly string[],
  context: MilestoneContext,
) {
  const player = db
    .prepare(
      'SELECT pitching FROM stats_player_totals WHERE season_id=? AND phase=? AND team_id=? AND player_id=?',
    )
    .get(...keys, playerId);
  if (!player) return;
  const line = JSON.parse(String(player.pitching)) as MetricCounts;
  if (!line.g) return;
  updateMilestoneSummary(
    db,
    'stats_player_totals',
    [...keys, playerId],
    milestoneMetrics(team, opponent, playerId, context),
  );
}

function milestoneMetrics(
  team: TeamBoxScore,
  opponent: TeamBoxScore,
  playerId: string,
  context: MilestoneContext,
): Record<'cg' | 'sho' | 'nh' | 'pg', number | null> {
  if (context.forfeited) return { cg: 0, sho: 0, nh: 0, pg: 0 };
  if (!team.pitchingAppearances || context.completeGame === undefined)
    return { cg: null, sho: null, nh: null, pg: null };
  const appearance = team.pitchingAppearances.find(({ playerId: id }) => id === playerId);
  if (!appearance) return { cg: 0, sho: 0, nh: 0, pg: 0 };
  const complete = context.completeGame?.pitcherId === playerId;
  return {
    cg: Number(complete),
    sho: Number(complete && context.completeGame?.shutout),
    nh: Number(isIndividualNoHitter(opponent, appearance.outs, complete, playerId, context)),
    pg: individualPerfectGame(team, opponent, appearance.outs, complete, playerId, context),
  };
}

function isIndividualNoHitter(
  opponent: TeamBoxScore,
  outs: number,
  complete: boolean,
  playerId: string,
  context: MilestoneContext,
) {
  if (context.tracking)
    return context.tracking.plays.some(
      (play) =>
        play.kind === 'noHitter' && play.side === context.side && play.playerId === playerId,
    );
  return complete && outs >= minimumNoHitterOuts(context.regulationInnings) && opponent.hits === 0;
}

function individualPerfectGame(
  team: TeamBoxScore,
  opponent: TeamBoxScore,
  outs: number,
  complete: boolean,
  playerId: string,
  context: MilestoneContext,
): number | null {
  if (context.tracking)
    return Number(
      context.tracking.plays.some(
        (play) =>
          play.kind === 'perfectGame' && play.side === context.side && play.playerId === playerId,
      ),
    );
  return complete &&
    outs >= minimumNoHitterOuts(context.regulationInnings) &&
    opponent.hits === 0 &&
    team.runs > opponent.runs
    ? null
    : 0;
}

function teamMilestoneMetrics(
  team: TeamBoxScore,
  opponent: TeamBoxScore,
  context: MilestoneContext,
): Record<'cg' | 'sho' | 'nh' | 'pg', number | null> {
  if (context.forfeited) return { cg: 0, sho: 0, nh: 0, pg: 0 };
  const noHitter =
    context.tracking === undefined
      ? Number(
          opponent.hits === 0 &&
            team.pitching.outs >= minimumNoHitterOuts(context.regulationInnings),
        )
      : Number(
          context.tracking.plays.some(
            (play) => play.kind === 'noHitter' && play.side === context.side,
          ),
        );
  const canBePerfect =
    team.runs > opponent.runs &&
    opponent.hits === 0 &&
    team.pitching.outs >= minimumNoHitterOuts(context.regulationInnings);
  const perfect =
    context.tracking === undefined
      ? canBePerfect
        ? null
        : 0
      : Number(
          context.tracking.plays.some(
            (play) => play.kind === 'perfectGame' && play.side === context.side,
          ),
        );
  return {
    cg: context.completeGame === undefined ? null : Number(context.completeGame !== null),
    sho: Number(opponent.runs === 0),
    nh: noHitter,
    pg: perfect,
  };
}

function updateMilestoneSummary(
  db: DatabaseSync,
  table: 'stats_player_totals' | 'stats_team_totals',
  keys: readonly string[],
  additions: Record<'cg' | 'sho' | 'nh' | 'pg', number | null>,
) {
  const identity =
    table === 'stats_player_totals'
      ? 'season_id=? AND phase=? AND team_id=? AND player_id=?'
      : 'season_id=? AND phase=? AND team_id=?';
  const prior = db
    .prepare(`SELECT pitching,pitching_missing FROM ${table} WHERE ${identity}`)
    .get(...keys);
  if (!prior) return;
  const pitching = JSON.parse(String(prior.pitching)) as MetricCounts;
  const missing = JSON.parse(String(prior.pitching_missing)) as MetricCounts;
  addMetrics(pitching, missing, additions);
  db.prepare(`UPDATE ${table} SET pitching=?,pitching_missing=? WHERE ${identity}`).run(
    JSON.stringify(pitching),
    JSON.stringify(missing),
    ...keys,
  );
}

function readNotableTracking(db: DatabaseSync, gameId: string): NotableGameTracking | undefined {
  const row = db
    .prepare(
      'SELECT status,fielders_complete AS fieldersComplete FROM notable_game_tracking WHERE game_id=?',
    )
    .get(gameId);
  if (!row) return undefined;
  const plays = db
    .prepare(
      'SELECT kind,side,team_id AS teamId,sequence,inning,player_id AS playerId,pitcher_ids AS pitcherIds FROM notable_plays WHERE game_id=?',
    )
    .all(gameId) as unknown as (Omit<NotablePlay, 'pitcherIds'> & {
    pitcherIds: string | null;
  })[];
  return {
    status: String(row.status) as NotableGameTracking['status'],
    fieldersComplete: Boolean(row.fieldersComplete),
    plays: plays.map(({ pitcherIds, ...play }) => ({
      ...play,
      ...(pitcherIds && { pitcherIds: JSON.parse(pitcherIds) as string[] }),
    })),
  };
}

function writeGame(db: DatabaseSync, row: Record<string, SQLInputValue>, gameId: string) {
  const frozen = JSON.parse(String(row.inputs)) as {
    fixture: ExhibitionFixture;
    engine?: number;
    trackGrandSlams?: boolean;
  };
  const boxes = JSON.parse(String(row.box_score)) as { away: TeamBoxScore; home: TeamBoxScore };
  const result = (JSON.parse(String(row.snapshot)) as { result?: GameResult }).result;
  const homers = JSON.parse(String(row.home_runs_by_batter)) as Record<string, number>;
  const decisions = row.pitching_decisions
    ? (JSON.parse(String(row.pitching_decisions)) as PitchingDecisions)
    : undefined;
  const events = readPositionEvents(db, gameId, boxes, frozen.engine ?? 1);
  for (const side of ['away', 'home'] as const) {
    const opponent = side === 'away' ? 'home' : 'away';
    const box = boxes[side];
    const teamId = String(side === 'away' ? row.away_team_id : row.home_team_id);
    const seasonId = String(
      side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id,
    );
    const keys = [seasonId, String(row.phase), teamId];
    const context: CreditContext = {
      engine: frozen.engine ?? 1,
      homers,
      starter: frozen.fixture[side].startingPitcher.id,
      decisions,
      ...(frozen.trackGrandSlams &&
        result?.plays && {
          grandSlams: grandSlamCounts(result.plays, side),
        }),
      opponentHomers: boxes[opponent].batting.reduce(
        (sum, batter) => sum + (homers[batter.playerId] ?? 0),
        0,
      ),
    };
    const won = row.forfeiting_side
      ? row.forfeiting_side !== side
      : box.runs > boxes[opponent].runs;
    const lost = row.forfeiting_side
      ? row.forfeiting_side === side
      : box.runs < boxes[opponent].runs;
    saveSummary(db, 'stats_team_totals', keys, teamSummary(box, context, won, lost));
    for (const [id, positions] of participation(
      box,
      frozen.fixture[side],
      result,
      side,
      context.engine,
      events,
    )) {
      const summary = playerSummary(box, id, context, positions);
      saveSummary(db, 'stats_player_totals', [...keys, id], summary);
      for (const position of positions)
        db.prepare(
          'INSERT OR IGNORE INTO stats_positions(season_id,phase,team_id,player_id,position) VALUES(?,?,?,?,?)',
        ).run(...keys, id, position);
    }
  }
}

function saveSummary(
  db: DatabaseSync,
  table: 'stats_team_totals' | 'stats_player_totals',
  keys: readonly string[],
  addition: SummaryPayload,
) {
  const identity =
    table === 'stats_player_totals'
      ? 'season_id=? AND phase=? AND team_id=? AND player_id=?'
      : 'season_id=? AND phase=? AND team_id=?';
  const prior = db.prepare(`SELECT * FROM ${table} WHERE ${identity}`).get(...keys);
  const summary = prior
    ? ({
        batting: JSON.parse(String(prior.batting)),
        pitching: JSON.parse(String(prior.pitching)),
        battingMissing: JSON.parse(String(prior.batting_missing)),
        pitchingMissing: JSON.parse(String(prior.pitching_missing)),
      } as SummaryPayload)
    : emptySummary();
  mergeSummary(summary, addition);
  const columns =
    table === 'stats_player_totals'
      ? 'season_id,phase,team_id,player_id'
      : 'season_id,phase,team_id';
  const values: SQLInputValue[] = [
    ...keys,
    JSON.stringify(summary.batting),
    JSON.stringify(summary.pitching),
    JSON.stringify(summary.battingMissing),
    JSON.stringify(summary.pitchingMissing),
  ];
  const gamesColumn = table === 'stats_team_totals' ? ',games' : '';
  if (table === 'stats_team_totals') values.push(Number(prior?.games ?? 0) + 1);
  db.prepare(
    `INSERT OR REPLACE INTO ${table}(${columns},batting,pitching,batting_missing,pitching_missing${gamesColumn}) VALUES(${values.map(() => '?').join(',')})`,
  ).run(...values);
}

/** A bounded writer task; readers consume only the compact summary tables. */
export function backfill(db: DatabaseSync, limit = 50) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50)
    throw new RangeError('Statistics backfill limit must be between 1 and 50.');
  const work = () => {
    backfillParkEvidence(db, limit);
    const rows = db
      .prepare(
        `SELECT r.game_id FROM league_game_results r
         LEFT JOIN stats_receipts s ON s.game_id=r.game_id
         LEFT JOIN stats_pitching_milestone_receipts m ON m.game_id=r.game_id
         LEFT JOIN stats_fielding_receipts f ON f.game_id=r.game_id
         WHERE s.game_id IS NULL OR m.game_id IS NULL OR f.game_id IS NULL
         ORDER BY r.completed_at,r.game_id LIMIT ?`,
      )
      .all(limit);
    for (const row of rows) {
      const gameId = String(row.game_id);
      rollupGame(db, gameId);
      rollupPitchingMilestones(db, gameId);
      rollupFielding(db, gameId);
    }
    const ready = !db
      .prepare(
        `SELECT 1 FROM league_game_results r
         LEFT JOIN stats_receipts s ON s.game_id=r.game_id
         LEFT JOIN stats_pitching_milestone_receipts m ON m.game_id=r.game_id
         LEFT JOIN stats_fielding_receipts f ON f.game_id=r.game_id
         WHERE s.game_id IS NULL OR m.game_id IS NULL OR f.game_id IS NULL LIMIT 1`,
      )
      .get();
    db.prepare(
      'UPDATE stats_progress SET revision=revision+(ready<>?),ready=? WHERE singleton=1',
    ).run(Number(ready), Number(ready));
    const progress = db
      .prepare('SELECT revision,ready FROM stats_progress WHERE singleton=1')
      .get()!;
    return {
      processed: rows.length,
      ready: Boolean(progress.ready),
      revision: Number(progress.revision),
    };
  };
  return db.isTransaction ? work() : inTransaction(db, work);
}
