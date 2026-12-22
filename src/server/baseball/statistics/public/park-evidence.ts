import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionFixture } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';
import { playerSummary, teamSummary, type CreditContext } from '../summaries/credits.ts';
import { emptySummary, mergeSummary, type SummaryPayload } from '../summaries/summary-model.ts';

/** Record each final once. Shared games contribute once to each distinct league season. */
export function recordParkEvidence(db: DatabaseSync, gameId: string) {
  if (!db.isTransaction) throw new Error('Park evidence requires a transaction.');
  const row = db
    .prepare(
      `
    SELECT g.season_id,g.away_season_id,g.phase,g.home_team_id,g.away_team_id,
      r.counts_stats,r.box_score,r.home_runs_by_batter,run.inputs,
      h.competition_kind AS home_kind,a.competition_kind AS away_kind
    FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
    LEFT JOIN league_game_runs run ON run.game_id=r.game_id
    JOIN seasons hs ON hs.id=g.season_id JOIN leagues h ON h.id=hs.league_id
    JOIN seasons ats ON ats.id=coalesce(g.away_season_id,g.season_id)
    JOIN leagues a ON a.id=ats.league_id WHERE r.game_id=?
  `,
    )
    .get(gameId);
  if (!row) return;
  if (!row.inputs) {
    db.prepare('INSERT OR IGNORE INTO park_stats_receipts(game_id) VALUES(?)').run(gameId);
    return;
  }
  const frozen = JSON.parse(String(row.inputs)) as { fixture: ExhibitionFixture; engine?: number };
  if (!frozen.fixture?.home?.startingPitcher || !frozen.fixture?.away?.startingPitcher) {
    db.prepare('INSERT OR IGNORE INTO park_stats_receipts(game_id) VALUES(?)').run(gameId);
    return;
  }
  const park = frozen.fixture.parkContext;
  if (
    !db
      .prepare('INSERT OR IGNORE INTO park_stats_receipts(game_id,park_id,revision) VALUES(?,?,?)')
      .run(gameId, park?.id ?? null, park?.revision ?? null).changes
  )
    return;
  if (!row.counts_stats || row.phase !== 'regular') return;
  const boxes = JSON.parse(String(row.box_score)) as { away: TeamBoxScore; home: TeamBoxScore };
  recordRoles(db, row, boxes, frozen.fixture);
  if (!park) return;
  recordSplits(db, row, boxes, frozen, park);
}

type Boxes = { away: TeamBoxScore; home: TeamBoxScore };
type Frozen = { fixture: ExhibitionFixture; engine?: number };
function recordRoles(
  db: DatabaseSync,
  row: Record<string, unknown>,
  boxes: Boxes,
  fixture: ExhibitionFixture,
) {
  for (const side of ['away', 'home'] as const) {
    if (row[side + '_kind'] !== 'ordinary') continue;
    const season = String(side === 'home' ? row.season_id : (row.away_season_id ?? row.season_id));
    const team = String(row[side + '_team_id']);
    const box = boxes[side];
    const players = new Set([
      ...box.batting.map((p) => p.playerId),
      ...(box.pitchingAppearances ?? []).map((p) => p.playerId),
      fixture[side].startingPitcher.id,
      ...(box.fielding ?? []).map((p) => p.playerId),
    ]);
    recordFieldCoverage(db, season, team, box);
    for (const player of players) {
      const dh = Number(
        Boolean(box.fielding?.some((p) => p.playerId === player && p.position === 'DH')),
      );
      db.prepare(
        `INSERT INTO public_role_stats VALUES(?,?,?,?,?,?)
        ON CONFLICT(season_id,team_id,player_id) DO UPDATE SET games=games+excluded.games,
        known_games=known_games+excluded.known_games,dh_games=dh_games+excluded.dh_games`,
      ).run(season, team, player, 1, Number(Array.isArray(box.fielding)), dh);
    }
  }
}
function recordFieldCoverage(db: DatabaseSync, season: string, team: string, box: TeamBoxScore) {
  for (const line of box.fielding ?? []) {
    if (line.position === 'P' || line.position === 'DH' || !box.fieldingReference) continue;
    const o = line.opportunities;
    if (o && (o.chances == null || o.errors == null)) continue;
    db.prepare(
      `INSERT INTO public_field_coverage VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(season_id,team_id,player_id,position) DO UPDATE SET
        games=games+excluded.games,chances=chances+excluded.chances,errors=errors+excluded.errors`,
    ).run(season, team, line.playerId, line.position, 1, o?.chances ?? 0, o?.errors ?? 0);
  }
}
function recordSplits(
  db: DatabaseSync,
  row: Record<string, unknown>,
  boxes: Boxes,
  frozen: Frozen,
  park: NonNullable<ExhibitionFixture['parkContext']>,
) {
  const homers = JSON.parse(String(row.home_runs_by_batter)) as Record<string, number>;
  const sides = ['away', 'home'] as const;
  const contexts = Object.fromEntries(
    sides.map((side) => {
      return [
        side,
        {
          engine: frozen.engine ?? 1,
          homers,
          opponentHomers:
            Object.values(homers).reduce((a, b) => a + b, 0) -
            boxes[side].batting.reduce((n, b) => n + (homers[b.playerId] ?? 0), 0),
          starter: frozen.fixture[side].startingPitcher.id,
        } satisfies CreditContext,
      ];
    }),
  ) as Record<(typeof sides)[number], CreditContext>;
  const summaries = Object.fromEntries(
    sides.map((side) => [side, teamSummary(boxes[side], contexts[side], false, false)]),
  ) as Record<(typeof sides)[number], SummaryPayload>;
  const seasons = new Set<string>();
  for (const side of sides) {
    if (row[side + '_kind'] !== 'ordinary') continue;
    const season = String(side === 'home' ? row.season_id : (row.away_season_id ?? row.season_id));
    if (seasons.has(season)) continue;
    seasons.add(season);
    for (const clubSide of sides) {
      const opponent = clubSide === 'home' ? 'away' : 'home';
      const key = [season, park.id, park.revision, String(row[clubSide + '_team_id'])] as const;
      const previous = db
        .prepare(
          'SELECT games,offense,defense FROM park_team_stats WHERE season_id=? AND park_id=? AND revision=? AND team_id=?',
        )
        .get(...key);
      const offense = previous
        ? (JSON.parse(String(previous.offense)) as SummaryPayload)
        : emptySummary();
      const defense = previous
        ? (JSON.parse(String(previous.defense)) as SummaryPayload)
        : emptySummary();
      mergeSummary(offense, summaries[clubSide]);
      mergeSummary(defense, summaries[opponent]);
      db.prepare(
        `INSERT INTO park_team_stats VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(season_id,park_id,revision,team_id) DO UPDATE SET
        games=excluded.games,offense=excluded.offense,defense=excluded.defense`,
      ).run(
        ...key,
        Number(previous?.games ?? 0) + 1,
        JSON.stringify(offense),
        JSON.stringify(defense),
      );
    }
  }
  for (const side of sides) {
    if (row[side + '_kind'] !== 'ordinary') continue;
    const season = String(side === 'home' ? row.season_id : (row.away_season_id ?? row.season_id));
    for (const { playerId } of boxes[side].batting) {
      const next = playerSummary(boxes[side], playerId, contexts[side]);
      const key = [
        season,
        park.id,
        park.revision,
        String(row[side + '_team_id']),
        playerId,
      ] as const;
      const previous = db
        .prepare(
          'SELECT batting,missing FROM park_player_stats WHERE season_id=? AND park_id=? AND revision=? AND team_id=? AND player_id=?',
        )
        .get(...key);
      if (previous) {
        next.batting = sumCounts(JSON.parse(String(previous.batting)), next.batting);
        next.battingMissing = sumCounts(JSON.parse(String(previous.missing)), next.battingMissing);
      }
      db.prepare(
        `INSERT INTO park_player_stats VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(season_id,park_id,revision,team_id,player_id) DO UPDATE SET
        batting=excluded.batting,missing=excluded.missing`,
      ).run(...key, JSON.stringify(next.batting), JSON.stringify(next.battingMissing));
    }
    recordPitcherSplits(db, boxes[side], contexts[side], [
      season,
      park.id,
      park.revision,
      String(row[side + '_team_id']),
    ]);
  }
}

function recordPitcherSplits(
  db: DatabaseSync,
  box: TeamBoxScore,
  context: CreditContext,
  scope: readonly [string, string, number, string],
) {
  const pitchers = box.pitchingAppearances?.map((p) => p.playerId) ?? [context.starter];
  for (const playerId of pitchers) {
    const next = playerSummary(box, playerId, context);
    const key = [...scope, playerId] as const;
    const previous = db
      .prepare(
        `SELECT pitching,missing FROM park_pitcher_stats
          WHERE season_id=? AND park_id=? AND revision=? AND team_id=? AND player_id=?`,
      )
      .get(...key);
    if (previous) {
      next.pitching = sumCounts(JSON.parse(String(previous.pitching)), next.pitching);
      next.pitchingMissing = sumCounts(JSON.parse(String(previous.missing)), next.pitchingMissing);
    }
    db.prepare(
      `INSERT INTO park_pitcher_stats VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(season_id,park_id,revision,team_id,player_id) DO UPDATE SET
        pitching=excluded.pitching,missing=excluded.missing`,
    ).run(...key, JSON.stringify(next.pitching), JSON.stringify(next.pitchingMissing));
  }
}

function sumCounts(a: SummaryPayload['batting'], b: SummaryPayload['batting']) {
  const sum = { ...a };
  for (const [key, value] of Object.entries(b))
    sum[key as keyof typeof sum] = (sum[key as keyof typeof sum] ?? 0) + value;
  return sum;
}

export function backfillParkEvidence(db: DatabaseSync, limit = 50) {
  const games = db
    .prepare(
      `SELECT r.game_id FROM league_game_results r
    LEFT JOIN park_stats_receipts p ON p.game_id=r.game_id
    WHERE p.game_id IS NULL ORDER BY r.completed_at,r.game_id LIMIT ?`,
    )
    .all(Math.min(50, limit));
  for (const { game_id } of games) recordParkEvidence(db, String(game_id));
  if (games.length)
    db.exec(
      'UPDATE stats_progress SET revision=revision+1,ordinary_revision=ordinary_revision+1 WHERE singleton=1',
    );
}

export function parkEvidencePending(db: DatabaseSync) {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM league_game_results r LEFT JOIN park_stats_receipts p
    ON p.game_id=r.game_id WHERE p.game_id IS NULL LIMIT 1`,
      )
      .get(),
  );
}
