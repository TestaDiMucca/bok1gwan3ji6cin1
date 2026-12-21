import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { GameResult, TeamBoxScore } from '#models/game-result';
import type { ExhibitionFixture } from '#models/exhibition';
import type { GamePhase } from '#models/league/league';
import type { RecordKind, RecordTier } from '#models/records';
import { grandSlamCounts } from '#server/baseball/statistics/summaries/grand-slams';
import { participation } from '#server/baseball/statistics/summaries/participation';
import {
  backfillLeaguePitchingStreakGame,
  recordLeagueStreakGame,
} from '#server/baseball/league/streaks/record';
import { readRecordStreaks } from '#server/baseball/league/streaks/reader';
import { recordGameMetrics } from '#server/baseball/league/streaks/game-metrics';
import {
  playerObservations,
  type PlayerObservation,
} from '#server/baseball/league/streaks/observations';
import { saveCandidates, type Candidate } from './store.ts';
import { recordScope, type RecordScope } from './scope.ts';
import type { LeagueEcosystem } from '#models/league/ecosystem';

type Side = 'away' | 'home';
type GameRow = Record<string, SQLInputValue>;
const sides = ['away', 'home'] as const;
interface Context {
  tier: RecordScope;
  phase: GamePhase;
  league: string;
  season: string;
  team: string;
}

/** Record a final once, after the season summaries and streak observations are saved. */
export function recordGame(db: DatabaseSync, game: string): boolean {
  if (!db.isTransaction) throw new Error('Records require a writer transaction.');
  const row = db
    .prepare(
      `SELECT g.*,r.box_score,r.home_runs_by_batter,r.counts_stats,r.forfeiting_side,
    run.inputs,run.snapshot,home.classification AS home_tier,home.league_id AS home_league,
    away.classification AS away_tier,away.league_id AS away_league,home.ecosystem AS home_ecosystem,
    away.ecosystem AS away_ecosystem,hl.competition_kind AS home_kind,
    al.competition_kind AS away_kind
    FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
    JOIN league_game_runs run ON run.game_id=g.id JOIN seasons home ON home.id=g.season_id
    JOIN seasons away ON away.id=coalesce(g.away_season_id,g.season_id)
    JOIN leagues hl ON hl.id=home.league_id JOIN leagues al ON al.id=away.league_id WHERE g.id=?`,
    )
    .get(game);
  if (
    !row ||
    !db.prepare('INSERT INTO record_game_receipts VALUES(?) ON CONFLICT DO NOTHING').run(game)
      .changes
  )
    return false;
  if (row.home_kind !== 'ordinary' && row.away_kind !== 'ordinary') return true;
  recordLeagueStreakGame(db, game);
  backfillLeaguePitchingStreakGame(db, game);
  const boxes = JSON.parse(String(row.box_score)) as Record<Side, TeamBoxScore>;
  const frozen = JSON.parse(String(row.inputs)) as { fixture: ExhibitionFixture; engine?: number };
  const result = (JSON.parse(String(row.snapshot)) as { result?: GameResult }).result;
  if (
    row.counts_stats &&
    !db.prepare('SELECT 1 FROM league_game_streak_metrics WHERE game_id=? LIMIT 1').get(game)
  )
    recoverGameMetrics(db, row, game, boxes, frozen);
  const candidates: Candidate[] = [];
  const phase = String(row.phase) as GamePhase;
  const homers = JSON.parse(String(row.home_runs_by_batter)) as Record<string, number>;
  const streakSubjects = new Set(
    db
      .prepare(
        `SELECT subject_id AS id FROM league_streak_observations
    WHERE game_id=? AND subject_kind='player' AND json_extract(observation,'$.hitting')='hit'
    UNION SELECT player_id FROM league_game_streak_metrics WHERE game_id=? AND result='+'
    UNION SELECT pitcher_id FROM league_pitching_streak_observations WHERE game_id=? AND instr(actions,'+')>0`,
      )
      .all(game, game, game)
      .map((row) => String(row.id)),
  );
  for (const side of sides) {
    if (row[`${side}_kind`] !== 'ordinary') continue;
    recordSide(db, candidates, row, side, boxes, frozen, result, phase, game, streakSubjects);
  }
  if (row.home_kind === 'ordinary' && row.counts_stats && !row.forfeiting_side)
    addGameCandidates(candidates, row, boxes, homers, phase, game);
  saveCandidates(db, candidates);
  if (db.prepare('SELECT ready FROM record_streak_rebuild WHERE singleton=1').get()?.ready)
    refreshLateFinal(db, row, phase, game);
  return true;
}

/** Recover only the game metrics supported by saved batting and pitching evidence. */
function recoverGameMetrics(
  db: DatabaseSync,
  row: GameRow,
  game: string,
  boxes: Record<Side, TeamBoxScore>,
  frozen: { fixture: ExhibitionFixture },
) {
  const observations = db
    .prepare(
      `SELECT season_id,subject_id,observation FROM league_streak_observations
    WHERE game_id=? AND subject_kind='player'`,
    )
    .all(game);
  for (const side of sides) {
    const season = String(side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id);
    const batters = playerObservations(boxes[side], [], false);
    for (const observation of observations) {
      const id = String(observation.subject_id);
      if (String(observation.season_id) !== season || !batters.has(id)) continue;
      batters.set(id, JSON.parse(String(observation.observation)) as PlayerObservation);
    }
    for (const [id, observation] of batters)
      if ((boxes[side].details?.batting[id]?.hitByPitch ?? 0) > 0)
        batters.set(id, { ...observation, reaching: '+' });
    recordGameMetrics(
      db,
      game,
      season,
      String(row.phase),
      batters,
      boxes[side],
      frozen.fixture[side].startingPitcher.id,
    );
  }
}

function recordSide(
  db: DatabaseSync,
  candidates: Candidate[],
  row: GameRow,
  side: Side,
  boxes: Record<Side, TeamBoxScore>,
  frozen: { fixture: ExhibitionFixture; engine?: number },
  result: GameResult | undefined,
  phase: GamePhase,
  game: string,
  streakSubjects: ReadonlySet<string>,
) {
  const ctx: Context = {
    tier: recordScope(
      String(row[`${side}_tier`]) as RecordTier,
      row[`${side}_ecosystem`] as LeagueEcosystem,
    ),
    phase,
    league: String(row[`${side}_league`]),
    season: String(side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id),
    team: String(row[`${side}_team_id`]),
  };
  const box = boxes[side];
  const make = (
    kind: RecordKind,
    key: string,
    type: Candidate['type'],
    subject: string,
    value: number,
    season?: string,
  ): Candidate => ({ ...ctx, kind, key, type, subject, value, season });
  const inning = Math.max(0, ...box.innings.map((runs) => runs ?? 0));
  if (row.counts_stats && !row.forfeiting_side)
    candidates.push(
      make('inningRuns', JSON.stringify([game, side]), 'game', game, inning, ctx.season),
    );
  if (row.counts_stats || row.forfeiting_side) {
    addStreaks(db, candidates, ctx, ctx.team, true);
    countTeamSeason(db, ctx, boxes, side, row.forfeiting_side);
  }
  if (!row.counts_stats || row.forfeiting_side) return;
  const participants = participation(
    box,
    frozen.fixture[side],
    result,
    side,
    frozen.engine ?? 1,
    [],
  );
  const slams = grandSlamCounts(result?.plays ?? [], side);
  const hits = new Map(box.batting.map((line) => [line.playerId, line.hits]));
  for (const player of participants.keys()) {
    increment(db, ctx, 'appearances', JSON.stringify([ctx.season, player]), 1);
    if (hits.get(player) === 4) countPlayerRecord(db, candidates, ctx, player, 'fourHitGames', 1);
    if (slams.get(player))
      countPlayerRecord(db, candidates, ctx, player, 'grandSlams', slams.get(player)!);
    if (streakSubjects.has(player)) addStreaks(db, candidates, ctx, player, false);
  }
}

function addGameCandidates(
  candidates: Candidate[],
  row: GameRow,
  boxes: Record<Side, TeamBoxScore>,
  homers: Record<string, number>,
  phase: GamePhase,
  game: string,
  side: Side = 'home',
) {
  const tier = recordScope(
    String(row[`${side}_tier`]) as RecordTier,
    row[`${side}_ecosystem`] as LeagueEcosystem,
  );
  const league = String(row[`${side}_league`]);
  const season = String(side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id);
  if (
    side === 'home' &&
    tier !== recordScope(String(row.away_tier) as RecordTier, row.away_ecosystem as LeagueEcosystem)
  )
    addGameCandidates(candidates, row, boxes, homers, phase, game, 'away');
  const make = (kind: RecordKind, value: number) =>
    candidates.push({
      tier,
      phase,
      kind,
      key: game,
      type: 'game',
      subject: game,
      league,
      season,
      value,
    });
  make(
    'gameHomeRuns',
    sides.reduce(
      (n, side) =>
        n + boxes[side].batting.reduce((sum, line) => sum + (homers[line.playerId] ?? 0), 0),
      0,
    ),
  );
  make('gameRuns', boxes.away.runs + boxes.home.runs);
  make('gameHits', boxes.away.hits + boxes.home.hits);
  make('gameStrikeouts', boxes.away.pitching.strikeouts + boxes.home.pitching.strikeouts);
  make('gameErrors', boxes.away.errors + boxes.home.errors);
  make(
    'gameInnings',
    Math.max(
      ...sides.flatMap((side) => boxes[side].innings.map((runs, i) => (runs === null ? 0 : i + 1))),
    ),
  );
  const steals = sides.map((side) => stolenBases(boxes[side]));
  if (steals.every((n) => n !== undefined))
    make(
      'gameSteals',
      steals.reduce<number>((sum, n) => sum + n!, 0),
    );
}

/** A late final can connect streaks in games that were already recorded. */
function refreshLateFinal(db: DatabaseSync, row: GameRow, phase: GamePhase, game: string) {
  for (const side of sides) {
    if (row[`${side}_kind`] !== 'ordinary') continue;
    const season = String(side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id);
    const team = String(row[`${side}_team_id`]);
    const slot = side === 'away' && row.away_season_id ? row.away_slot : row.slot;
    const later = db
      .prepare(
        `SELECT 1 FROM season_schedule g JOIN seasons s ON s.id=g.calendar_season_id
        JOIN league_game_results r ON r.game_id=g.id WHERE g.calendar_season_id=? AND g.phase=?
        AND ? IN (g.home_team_id,g.away_team_id) AND (g.slate,g.calendar_slot,g.id)>(?,?,?) LIMIT 1`,
      )
      .get(season, phase, team, row.slate, slot, game);
    if (later) refreshFollowingStreaks(db, String(row[`${side}_league`]), phase, season, team);
  }
}

function refreshFollowingStreaks(
  db: DatabaseSync,
  league: string,
  phase: GamePhase,
  season: string,
  team: string,
) {
  const subjects = db
    .prepare(
      `SELECT DISTINCT tier,league_id,subject_type,subject_id FROM record_candidates c
    WHERE phase=? AND tier=(SELECT CASE WHEN ecosystem='men' THEN classification ELSE ecosystem||'/'||classification END FROM seasons WHERE id=?)
      AND kind IN ('winStreak','lossStreak','hittingStreak','reachingStreak','scorelessStreak','qualityStreak')
    AND ((subject_type='team' AND league_id=? AND subject_id=?) OR (subject_type='player' AND EXISTS (
      SELECT 1 FROM stats_player_totals p WHERE p.season_id=? AND p.phase=c.phase
        AND p.team_id=? AND p.player_id=c.subject_id)))`,
    )
    .all(phase, season, league, team, season, team);
  for (const subject of subjects)
    refreshRecordSubject(
      db,
      String(subject.tier) as RecordScope,
      phase,
      String(subject.league_id),
      String(subject.subject_type) === 'team' ? 'team' : 'player',
      String(subject.subject_id),
    );
}

export function refreshRecordSubject(
  db: DatabaseSync,
  tier: RecordScope,
  phase: GamePhase,
  league: string,
  type: 'team' | 'player',
  subject: string,
) {
  const key = type === 'team' ? JSON.stringify([league, subject]) : subject;
  const values = readRecordStreaks(db, league, phase, subject, type === 'team', tier);
  saveCandidates(
    db,
    [...values].map(([kind, value]) => ({
      tier,
      phase,
      league,
      type,
      subject,
      key,
      kind: kind as RecordKind,
      value,
    })),
  );
}

function stolenBases(box: TeamBoxScore): number | undefined {
  if ((box.details?.scoringVersion ?? 0) < 4) return undefined;
  return Object.values(box.details!.batting).reduce((n, line) => n + (line.stolenBases ?? 0), 0);
}

function increment(
  db: DatabaseSync,
  ctx: Context,
  kind: RecordKind,
  subject: string,
  value: number,
) {
  return Number(
    db
      .prepare(
        `INSERT INTO record_counts VALUES(?,?,?,?,?) ON CONFLICT(tier,phase,kind,subject_id)
    DO UPDATE SET value=value+excluded.value RETURNING value`,
      )
      .get(ctx.tier, ctx.phase, kind, subject, value)!.value,
  );
}

function countTeamSeason(
  db: DatabaseSync,
  ctx: Context,
  boxes: Record<Side, TeamBoxScore>,
  side: Side,
  forfeit: unknown,
) {
  const other = side === 'away' ? 'home' : 'away';
  const won =
    forfeit === 'away' || forfeit === 'home'
      ? forfeit !== side
      : boxes[side].runs > boxes[other].runs;
  const lost =
    forfeit === 'away' || forfeit === 'home'
      ? forfeit === side
      : boxes[side].runs < boxes[other].runs;
  const key = JSON.stringify([ctx.season, ctx.team]);
  for (const [kind, value] of Object.entries({
    teamWins: Number(won),
    teamLosses: Number(lost),
    teamRuns: boxes[side].runs,
    teamRunsAllowed: boxes[other].runs,
  }) as [RecordKind, number][]) {
    if (value > 0) increment(db, ctx, kind, key, value);
  }
}

function addStreaks(
  db: DatabaseSync,
  out: Candidate[],
  ctx: Context,
  subject: string,
  team: boolean,
) {
  for (const [kind, value] of readRecordStreaks(db, ctx.league, ctx.phase, subject, team, ctx.tier))
    out.push({
      ...ctx,
      kind: kind as RecordKind,
      key: team ? JSON.stringify([ctx.league, subject]) : subject,
      type: team ? 'team' : 'player',
      subject,
      value,
    });
}

function countPlayerRecord(
  db: DatabaseSync,
  out: Candidate[],
  ctx: Context,
  player: string,
  kind: 'fourHitGames' | 'grandSlams',
  amount: number,
) {
  const value = increment(db, ctx, kind, player, amount);
  out.push({ ...ctx, kind, key: player, type: 'player', subject: player, value });
}
