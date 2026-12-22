import type { DatabaseSync } from 'node:sqlite';
import { playerDevelopmentPolicy } from '#data/player-development';
import { hasFrozenRoster } from '#server/baseball/league/game/roster-lock';
import { developmentEvidence } from './evidence.ts';
import { permitsPositionRemoval } from './coverage.ts';
import { canBecomeDh, hasParticipation, positionDecision, type Positions } from './policy.ts';

const positionKeys = ['position', 'secondaryPositions', 'trainedPositions'] as const;

function positionsOf(player: Positions): Positions {
  return {
    position: player.position,
    ...(player.secondaryPositions && { secondaryPositions: player.secondaryPositions }),
    ...(player.trainedPositions && { trainedPositions: player.trainedPositions }),
  };
}

function withPositions<T extends Positions>(player: T, positions: Positions): T {
  const next = { ...player };
  for (const key of positionKeys) delete (next as Partial<Positions>)[key];
  return { ...next, ...positions };
}

function requiresCoverageCheck(decision: ReturnType<typeof positionDecision>) {
  return decision?.outcome === 'removed' || decision?.outcome === 'converted';
}

/** Review a completed ordinary season in the offseason writer transaction. */
export function developPlayers(db: DatabaseSync, season: string, now: number) {
  if (!db.isTransaction) throw new Error('Player development requires a writer transaction.');
  const source = db
    .prepare(
      `SELECT s.seed FROM seasons s JOIN leagues l ON l.id=s.league_id
    JOIN season_playoffs p ON p.season_id=s.id WHERE s.id=? AND l.competition_kind='ordinary'
      AND p.champion_team_id IS NOT NULL`,
    )
    .get(season);
  if (!source) return;
  const candidates = developmentEvidence(db, season);
  const prior = db.prepare(
    'SELECT 1 FROM player_development_receipts WHERE season_id=? AND player_id=?',
  );
  const receipt = db.prepare(`INSERT INTO player_development_receipts
    (season_id,player_id,outcome,before_positions,after_positions,evidence) VALUES(?,?,?,?,?,?)`);
  const current = db.prepare(`SELECT p.player,p.revision,m.team_id FROM players p
    LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE p.id=? AND p.retired=0`);
  const update = db.prepare(
    'UPDATE players SET player=?,revision=revision+1 WHERE id=? AND revision=?',
  );
  for (const candidate of candidates) {
    const { id, team, profile, throws, revision, evidence, grade, demotion } = candidate;
    if (
      prior.get(season, id) ||
      !hasParticipation(evidence) ||
      (!demotion && grade !== 'D' && grade !== 'F' && !canBecomeDh(evidence))
    )
      continue;
    const before = positionsOf(profile);
    let after = before;
    let outcome: 'added' | 'removed' | 'converted' | 'unchanged' | 'skipped' = 'unchanged';
    const latest = current.get(id);
    if (
      !latest ||
      latest.revision !== revision ||
      latest.team_id !== team ||
      hasFrozenRoster(db, [team])
    ) {
      outcome = 'skipped';
    } else {
      const player = { ...before, throws };
      let decision = positionDecision(player, evidence, Number(source.seed), season, id);
      if (
        requiresCoverageCheck(decision) &&
        !permitsPositionRemoval(db, team, id, decision.positions, now)
      )
        decision = positionDecision(player, evidence, Number(source.seed), season, id, false);
      if (decision) {
        after = decision.positions;
        outcome = decision.outcome;
        const changed = update.run(JSON.stringify(withPositions(profile, after)), id, revision);
        if (!changed.changes) throw new Error('The player revision changed during development.');
        db.prepare('UPDATE teams SET revision=revision+1 WHERE id=?').run(team);
      }
    }
    receipt.run(
      season,
      id,
      outcome,
      JSON.stringify(before),
      JSON.stringify(after),
      JSON.stringify({
        policy: playerDevelopmentPolicy.version,
        team,
        revision,
        grade,
        demotion,
        ...evidence,
      }),
    );
  }
}

/** Restore only positions still equal to the recorded result of this season. */
export function resetPlayerDevelopment(
  db: DatabaseSync,
  seasons: readonly string[],
  scoped = false,
) {
  if (!seasons.length) return;
  const rows = db
    .prepare(
      `SELECT player_id,before_positions,after_positions FROM player_development_receipts
    WHERE season_id IN (SELECT value FROM json_each(?)) AND outcome IN ('added','removed','converted')`,
    )
    .all(JSON.stringify(seasons));
  for (const row of rows) {
    if (
      scoped &&
      !db
        .prepare(
          `SELECT 1 FROM player_memberships m JOIN season_clubs c
      ON c.team_id=m.team_id OR EXISTS(SELECT 1 FROM club_farm_links f
        WHERE f.parent_team_id=c.team_id AND f.farm_team_id=m.team_id AND f.kind='automatic' AND f.active=1)
      WHERE m.player_id=? AND m.ended_at IS NULL AND c.season_id IN (SELECT value FROM json_each(?))`,
        )
        .get(row.player_id, JSON.stringify(seasons))
    )
      continue;
    const current = db.prepare('SELECT player,revision FROM players WHERE id=?').get(row.player_id);
    if (!current) continue;
    const player = JSON.parse(String(current.player)) as Positions;
    if (
      JSON.stringify(positionsOf(player)) !==
      JSON.stringify(positionsOf(JSON.parse(String(row.after_positions)) as Positions))
    )
      continue;
    const restored = withPositions(player, JSON.parse(String(row.before_positions)) as Positions);
    db.prepare('UPDATE players SET player=?,revision=revision+1 WHERE id=? AND revision=?').run(
      JSON.stringify(restored),
      row.player_id,
      current.revision,
    );
    db.prepare(
      `UPDATE teams SET revision=revision+1 WHERE id IN
      (SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL)`,
    ).run(row.player_id);
  }
  db.prepare(
    'DELETE FROM player_development_receipts WHERE season_id IN (SELECT value FROM json_each(?))',
  ).run(JSON.stringify(seasons));
  db.prepare(
    'UPDATE farm_move_receipts SET source_season_id=NULL WHERE source_season_id IN (SELECT value FROM json_each(?))',
  ).run(JSON.stringify(seasons));
}
