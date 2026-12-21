import { fieldingEvidence } from '#helpers/fielding-evidence';
import type { DatabaseSync } from 'node:sqlite';
import type { FieldingLine, PlateAppearanceEvent, TeamBoxScore } from '#models/game-result';

type Counts = Record<string, number>;

/** Roll up recorded fielding lines once, including games finalized before this policy. */
export function rollupFielding(db: DatabaseSync, gameId: string): boolean {
  if (!db.isTransaction) throw new Error('Fielding rollups require a transaction.');
  const row = db
    .prepare(
      `SELECT r.box_score,r.counts_stats,g.season_id,g.away_season_id,
    json_extract(run.snapshot,'$.result.plays') AS plays,
    g.phase,g.away_team_id,g.home_team_id FROM league_game_results r
    JOIN scheduled_games g ON g.id=r.game_id LEFT JOIN league_game_runs run ON run.game_id=r.game_id WHERE r.game_id=?`,
    )
    .get(gameId);
  if (
    !row ||
    !db
      .prepare('INSERT INTO stats_fielding_receipts(game_id) VALUES(?) ON CONFLICT DO NOTHING')
      .run(gameId).changes
  )
    return false;
  if (!row.counts_stats) return true;
  const boxes = JSON.parse(String(row.box_score)) as { away: TeamBoxScore; home: TeamBoxScore };
  if (row.plays && (boxes.away.fieldingReference || boxes.home.fieldingReference))
    saveOpportunities(db, gameId, JSON.parse(String(row.plays)) as PlateAppearanceEvent[]);
  for (const side of ['away', 'home'] as const) rollupSide(db, row, side, boxes[side]);
  return true;
}

function saveOpportunities(
  db: DatabaseSync,
  gameId: string,
  plays: readonly PlateAppearanceEvent[],
) {
  const insert = db.prepare(`INSERT INTO stats_fielding_opportunities
    (game_id,play_index,batting,player_id,position,ball_kind,reference_version,expected_outs,actual_out)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(game_id,play_index,batting) DO NOTHING`);
  for (const [index, play] of plays.entries()) {
    const fielding = fieldingEvidence(play.contact);
    const opportunity = fielding?.opportunity;
    if (!fielding || !opportunity?.playerId) continue;
    insert.run(
      gameId,
      index,
      play.batting,
      opportunity.playerId,
      fielding.fielder,
      play.contact!.kind,
      opportunity.version,
      opportunity.expectedOuts,
      Number(play.defense.some(({ retires }) => retires === play.batterId)),
    );
  }
}

function rollupSide(
  db: DatabaseSync,
  row: Record<string, unknown>,
  side: 'away' | 'home',
  box: TeamBoxScore,
) {
  if (!box.fielding) return;
  const season = String(side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id);
  const team = String(side === 'away' ? row.away_team_id : row.home_team_id);
  const groups = new Map<string, { counts: Counts; reference: boolean }>();
  for (const line of box.fielding) {
    if (line.position === 'DH') continue;
    for (const player of ['', line.playerId]) {
      for (const position of ['ALL', line.position]) {
        const key = JSON.stringify([player, position]);
        const group = groups.get(key) ?? {
          counts: {},
          reference: Boolean(box.fieldingReference),
        };
        addLine(
          group.counts,
          line,
          Boolean(box.fieldingReference),
          (box.details?.scoringVersion ?? 0) >= 4,
        );
        groups.set(key, group);
      }
    }
  }
  for (const [key, group] of groups)
    saveGroup(db, [season, String(row.phase), team], box, key, group);
}

function saveGroup(
  db: DatabaseSync,
  scope: string[],
  box: TeamBoxScore,
  key: string,
  group: { counts: Counts; reference: boolean },
) {
  const [player, position] = JSON.parse(key) as [string, string];
  group.counts.g = 1;
  group.counts.referenceGames = Number(group.reference);
  group.counts.catcherGames = Number(Boolean(group.counts.catcherGames));
  group.counts.pbGames = Number((box.details?.scoringVersion ?? 0) >= 4);
  if (player === '') {
    group.counts.fieldOuts = position === 'ALL' ? box.pitching.outs : group.counts.fieldOuts;
    if (position === 'ALL') {
      group.counts.dp = box.fieldingDoublePlays ?? 0;
      group.counts.dpGames = Number(box.fieldingDoublePlays !== undefined);
    } else group.counts.dpGames = 1;
  } else group.counts.dpGames = 1;
  const keys = [...scope, player, position];
  const previous = db
    .prepare(
      `SELECT counts FROM stats_fielding_totals
    WHERE season_id=? AND phase=? AND team_id=? AND player_id=? AND position=?`,
    )
    .get(...keys);
  const counts = previous ? (JSON.parse(String(previous.counts)) as Counts) : {};
  for (const [metric, value] of Object.entries(group.counts))
    counts[metric] = (counts[metric] ?? 0) + value;
  db.prepare('INSERT OR REPLACE INTO stats_fielding_totals VALUES(?,?,?,?,?,?)').run(
    ...keys,
    JSON.stringify(counts),
  );
}

function addLine(counts: Counts, line: FieldingLine, reference: boolean, passedBalls: boolean) {
  const values = {
    fieldOuts: line.outs,
    po: line.putouts,
    assists: line.assists,
    errors: line.errors,
    dp: line.doublePlays,
    ...(line.position === 'C' && { catcherGames: 1 }),
    ...(passedBalls && { pb: line.passedBalls ?? 0 }),
    ...(reference && {
      opportunities: line.opportunities?.count ?? 0,
      expectedOuts: line.opportunities?.expectedOuts ?? 0,
      recordedOuts: line.opportunities?.outs ?? 0,
      catcherSb: line.stolenBasesAllowed ?? 0,
      catcherCs: line.catcherCaughtStealing ?? 0,
    }),
  };
  for (const [metric, value] of Object.entries(values))
    counts[metric] = (counts[metric] ?? 0) + value;
}
