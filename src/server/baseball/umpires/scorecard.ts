import { zoneEvidence } from '#simulation/decisions/umpires/observations';
import type { DatabaseSync } from 'node:sqlite';
import type { UmpireCall, UmpireScorecard } from '#models/umpire';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { UmpirePolicy } from '#simulation/models/umpire-policy';

export const scorecardSumColumns = [
  'pitches',
  'correct',
  'edgePitches',
  'edgeCorrect',
  'consistent',
  'comparable',
  'baserunnerCalls',
  'baserunnerCorrect',
]
  .map((key) => {
    const legacy =
      key === 'baserunnerCalls'
        ? 'homeCalls'
        : key === 'baserunnerCorrect'
          ? 'homeCorrect'
          : undefined;
    const value = `json_extract(a.scorecard,'$.${key}')`;
    return `sum(${legacy ? `coalesce(${value},json_extract(a.scorecard,'$.${legacy}'),0)` : value}) AS ${key}`;
  })
  .join(',');

/** Read older scorecards whose baserunner evidence covered home only. */
export function readScorecard(json: string): UmpireScorecard {
  const card = JSON.parse(json) as UmpireScorecard & { homeCalls?: number; homeCorrect?: number };
  return {
    ...card,
    baserunnerCalls: card.baserunnerCalls ?? card.homeCalls ?? 0,
    baserunnerCorrect: card.baserunnerCorrect ?? card.homeCorrect ?? 0,
  };
}

export function scoreUmpire(calls: readonly UmpireCall[], edgeWidth: number): UmpireScorecard {
  let pitches = 0,
    correct = 0,
    edgePitches = 0,
    edgeCorrect = 0,
    baserunnerCalls = 0,
    baserunnerCorrect = 0;
  const bins = new Map<string, [number, number]>();
  for (const call of calls) {
    if (call.kind !== 'pitch') {
      baserunnerCalls++;
      if (call.reference === call.ruling) baserunnerCorrect++;
      continue;
    }
    pitches++;
    if (call.reference === call.ruling) correct++;
    if (Math.abs(call.margin) <= edgeWidth) {
      edgePitches++;
      if (call.reference === call.ruling) edgeCorrect++;
    }
    // Compare calls within quarter-zone location bins in this game only.
    const key = Math.round(call.x * 4) + '/' + Math.round(call.y * 4);
    const bin = bins.get(key) ?? [0, 0];
    bin[Number(call.ruling === 'calledStrike')]++;
    bins.set(key, bin);
  }
  let consistent = 0,
    comparable = 0;
  for (const [balls, strikes] of bins.values()) {
    if (balls + strikes < 2) continue;
    comparable += balls + strikes;
    consistent += Math.max(balls, strikes);
  }
  return {
    pitches,
    correct,
    edgePitches,
    edgeCorrect,
    consistent,
    comparable,
    baserunnerCalls,
    baserunnerCorrect,
  };
}

export function addScorecards(cards: readonly UmpireScorecard[]): UmpireScorecard {
  const sum = scoreUmpire([], 0);
  return cards.reduce(
    (a, b) => ({
      pitches: a.pitches + b.pitches,
      correct: a.correct + b.correct,
      edgePitches: a.edgePitches + b.edgePitches,
      edgeCorrect: a.edgeCorrect + b.edgeCorrect,
      consistent: a.consistent + b.consistent,
      comparable: a.comparable + b.comparable,
      baserunnerCalls: a.baserunnerCalls + b.baserunnerCalls,
      baserunnerCorrect: a.baserunnerCorrect + b.baserunnerCorrect,
    }),
    sum,
  );
}

export function recordUmpireAudit(db: DatabaseSync, gameId: string, completedAt: number) {
  const row = db
    .prepare(
      `SELECT r.inputs,r.snapshot,g.season_id,g.phase FROM league_game_runs r
    JOIN scheduled_games g ON g.id=r.game_id WHERE r.game_id=?`,
    )
    .get(gameId);
  if (!row) return;
  const frozen = JSON.parse(String(row.inputs)) as {
    fixture?: { umpire?: { crewId: string | null; chief: string } };
    tuning?: { umpire?: UmpirePolicy };
  };
  const policy = frozen.tuning?.umpire;
  if (!policy || !frozen.fixture?.umpire) return;
  const snapshot = JSON.parse(String(row.snapshot)) as ExhibitionSnapshot;
  if (snapshot.status !== 'final' || !snapshot.result.umpireCalls) return;
  const calls = snapshot.result.umpireCalls;
  db.prepare(
    `INSERT INTO umpire_game_audits(game_id,season_id,crew_id,chief,phase,completed_at,scorecard,zone_evidence,calls)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(game_id) DO NOTHING`,
  ).run(
    gameId,
    String(row.season_id),
    frozen.fixture.umpire.crewId,
    frozen.fixture.umpire.chief,
    String(row.phase),
    completedAt,
    JSON.stringify(scoreUmpire(calls, policy.edgeWidth)),
    JSON.stringify(zoneEvidence(calls, policy.edgeWidth)),
    JSON.stringify(calls),
  );
}

export function readUmpireAudits(
  db: DatabaseSync,
  leagueId: string,
  cutoff: number,
  seasonId?: string,
) {
  return db
    .prepare(
      `SELECT a.crew_id,${scorecardSumColumns}
    FROM umpire_game_audits a
    JOIN seasons s ON s.id=a.season_id WHERE s.league_id=? AND a.completed_at<=?
    AND a.phase='regular' AND a.crew_id IS NOT NULL ${seasonId ? 'AND a.season_id=?' : ''} GROUP BY a.crew_id`,
    )
    .all(leagueId, cutoff, ...(seasonId ? [seasonId] : []))
    .map(({ crew_id, ...card }) => ({
      crewId: crew_id == null ? null : String(crew_id),
      card: card as unknown as UmpireScorecard,
    }));
}
