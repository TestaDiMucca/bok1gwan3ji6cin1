import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionFixture, ExhibitionTeam, Player, PlayerMomentum } from '#models/exhibition';
import type { BattingSide, GameForfeit, GameResult, TeamBoxScore } from '#models/game-result';
import { gamePlayers } from '#helpers/game-players';
import { individualPitchingMilestones } from '#helpers/statistics/pitching-milestones';

export interface MomentumHistoryBoundary {
  readonly gameId: string;
  readonly completedBefore: number;
}

export function freezeMomentum<T extends Player>(
  players: readonly T[],
  history: Readonly<Record<string, PlayerMomentum>>,
): T[] {
  return players.map((player) => ({ ...player, momentum: history[player.id] }));
}

/**
 * Read the last committed appearance across clubs and seasons. The caller supplies
 * the freeze time, not the scheduled start, as the completion boundary.
 */
export function readPlayerMomentum(
  db: DatabaseSync,
  playerIds: readonly string[],
  boundary: MomentumHistoryBoundary,
): Readonly<Record<string, PlayerMomentum>> {
  if (!playerIds.length) return {};
  const pending = new Set(playerIds);
  const result: Record<string, PlayerMomentum> = {};
  const current = db
    .prepare('SELECT scheduled_at FROM scheduled_games WHERE id=?')
    .get(boundary.gameId);
  if (!current) throw new Error(`Missing scheduled game ${boundary.gameId}.`);
  const rows = db
    .prepare(
      `SELECT r.game_id AS id,r.box_score AS box,r.forfeiting_side AS forfeitingSide,
              r.counts_stats AS countsStats,run.inputs
       FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
       LEFT JOIN league_game_runs run ON run.game_id=r.game_id
       WHERE r.game_id<>$game AND r.completed_at<=$cutoff
         AND ($scheduled IS NULL OR g.scheduled_at IS NULL OR g.scheduled_at<=$scheduled)
         AND NOT EXISTS (
           SELECT 1 FROM season_schedule old JOIN season_schedule current
             ON old.calendar_season_id=current.calendar_season_id
           WHERE old.id=g.id AND current.id=$game
             AND (old.slate>current.slate OR
               (old.slate=current.slate AND old.calendar_slot>=current.calendar_slot))
         )
         AND (
           EXISTS (
             SELECT 1 FROM json_tree(r.box_score) item
             WHERE item.type='text' AND item.atom IN (SELECT value FROM json_each($players))
           ) OR EXISTS (
             SELECT 1 FROM json_tree(run.inputs, '$.fixture') item
             WHERE item.type='text' AND item.atom IN (SELECT value FROM json_each($players))
           )
         )
       ORDER BY r.completed_at DESC,r.rowid DESC,g.id DESC`,
    )
    .iterate({
      $game: boundary.gameId,
      $cutoff: boundary.completedBefore,
      $scheduled: current.scheduled_at ?? null,
      $players: JSON.stringify([...pending]),
    });
  for (const row of rows) {
    for (const [id, value] of Object.entries(rowMomentum(row))) {
      if (!pending.delete(id)) continue;
      result[id] = value;
    }
    if (!pending.size) break;
  }
  return result;
}

function rowMomentum(row: Record<string, unknown>): Readonly<Record<string, PlayerMomentum>> {
  const boxes = JSON.parse(String(row.box)) as Partial<GameResult>;
  const frozen = row.inputs
    ? (JSON.parse(String(row.inputs)) as { fixture?: ExhibitionFixture; engine?: number })
    : undefined;
  if (row.forfeitingSide && !row.countsStats && !wasPlayed(boxes.away, boxes.home)) return {};
  const forfeit: GameForfeit | undefined = row.forfeitingSide
    ? {
        losingSide: row.forfeitingSide as BattingSide,
        stage: 'inGame',
        inning: 1,
        countsStats: Boolean(row.countsStats),
      }
    : undefined;
  return projectMomentum(String(row.id), boxes.away, boxes.home, forfeit, frozen);
}

/** Project one final box without reading or mutating game state. */
export function gameMomentum(
  gameId: string,
  away: TeamBoxScore,
  home: TeamBoxScore,
  forfeit?: GameForfeit,
  frozen?: { readonly fixture?: ExhibitionFixture; readonly engine?: number },
): Readonly<Record<string, PlayerMomentum>> {
  return projectMomentum(gameId, away, home, forfeit, frozen);
}

function projectMomentum(
  gameId: string,
  away?: TeamBoxScore,
  home?: TeamBoxScore,
  forfeit?: GameForfeit,
  frozen?: { readonly fixture?: ExhibitionFixture; readonly engine?: number },
): Readonly<Record<string, PlayerMomentum>> {
  const result: Record<string, PlayerMomentum> = {};
  for (const [side, team, opponent] of [
    ['away', away, home],
    ['home', home, away],
  ] as const) {
    const club = frozen?.fixture?.[side];
    if (!team) {
      for (const id of uncertainClub(club)) result[id] = { gameId };
      continue;
    }
    const milestone = pitchingMilestone(team, opponent, forfeit);
    const batting = new Map((team.batting ?? []).map((line) => [line.playerId, line]));
    const ids = appearanceIds(team, club, frozen?.engine);
    for (const id of ids) {
      result[id] = playerMomentum(gameId, id, batting.get(id)?.hits, milestone, forfeit);
    }
    addUncertainEntries(result, team, ids, gameId);
  }
  return result;
}

function addUncertainEntries(
  result: Record<string, PlayerMomentum>,
  team: TeamBoxScore,
  ids: ReadonlySet<string>,
  gameId: string,
) {
  for (const { playerId } of [...(team.batting ?? []), ...(team.battingOrder ?? [])])
    if (!ids.has(playerId)) result[playerId] = { gameId };
}

function pitchingMilestone(team: TeamBoxScore, opponent?: TeamBoxScore, forfeit?: GameForfeit) {
  if (forfeit) return null;
  if (!team.pitching || typeof opponent?.runs !== 'number' || !Number.isFinite(opponent.runs))
    return undefined;
  return individualPitchingMilestones(team, opponent);
}

function uncertainClub(club?: ExhibitionTeam) {
  if (!club) return [];
  return gamePlayers(club).map(({ id }) => id);
}

function playerMomentum(
  gameId: string,
  id: string,
  hits: number | undefined,
  milestone: ReturnType<typeof individualPitchingMilestones>,
  forfeit?: GameForfeit,
): PlayerMomentum {
  const battingHit =
    forfeit && !forfeit.countsStats
      ? false
      : typeof hits === 'number' && Number.isFinite(hits)
        ? hits > 0
        : undefined;
  const pitchingShutout =
    milestone === undefined ? undefined : milestone?.pitcherId === id && milestone.shutout;
  return {
    gameId,
    ...(battingHit !== undefined && { battingHit }),
    ...(pitchingShutout !== undefined && { pitchingShutout }),
  };
}

function appearanceIds(team: TeamBoxScore, club?: ExhibitionTeam, engine = 1) {
  const ids = new Set([
    ...(team.batting ?? [])
      .filter(
        (line) =>
          [line.atBats, line.walks, line.runs, line.hits, line.strikeouts].some(
            (value) => typeof value === 'number' && value > 0,
          ) || (team.details?.batting?.[line.playerId]?.plateAppearances ?? 0) > 0,
      )
      .map(({ playerId }) => playerId),
    ...(team.battingOrder ?? [])
      .filter(({ roles }) => roles?.includes('PH') || roles?.includes('PR'))
      .map(({ playerId }) => playerId),
    ...(team.pitchingAppearances ?? []).filter(pitched).map(({ playerId }) => playerId),
    ...(team.fielding ?? []).filter(({ games }) => games > 0).map(({ playerId }) => playerId),
  ]);
  addLegacyAppearances(ids, team, club, engine);
  return ids;
}

function addLegacyAppearances(
  ids: Set<string>,
  team: TeamBoxScore,
  club: ExhibitionTeam | undefined,
  engine: number,
) {
  if (!club || !team.pitching || !pitched({ ...team.pitching, details: team.details?.pitching }))
    return;
  if (!team.pitchingAppearances) ids.add(club.startingPitcher.id);
  if (!team.fielding && engine < 5)
    for (const player of club.lineup) if (player.position !== 'DH') ids.add(player.id);
}

function pitched(
  line: TeamBoxScore['pitching'] & {
    details?: Partial<import('#models/game-result').PitcherBoxDetails>;
  },
) {
  return [
    line.pitches,
    line.outs,
    line.walks,
    line.hits,
    line.runs,
    line.strikeouts,
    line.details?.battersFaced,
    line.details?.hitBatters,
    line.details?.balks,
    line.details?.pickoffs,
    line.details?.wildPitches,
  ].some((value) => (value ?? 0) > 0);
}

function wasPlayed(away?: TeamBoxScore, home?: TeamBoxScore) {
  return [away, home].some(
    (team) =>
      team &&
      ((team.pitching && pitched({ ...team.pitching, details: team.details?.pitching })) ||
        team.innings?.some((runs) => runs !== null) ||
        appearanceIds(team).size > 0),
  );
}
