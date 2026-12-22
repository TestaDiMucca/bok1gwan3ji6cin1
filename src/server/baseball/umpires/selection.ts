import { zoneFromEvidence, type ZoneEvidence } from '#simulation/decisions/umpires/observations';
import type { DatabaseSync } from 'node:sqlite';
import type { FrozenUmpire, UmpireScorecard, UmpireZone } from '#models/umpire';
import type { ExhibitionFixture } from '#models/exhibition';
import { randomFor } from '#helpers/generation/selection';
import { referenceZone } from '#simulation/decisions/umpires/calls';
import { addScorecards, readUmpireAudits } from './scorecard.ts';

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

const selectionPolicy = {
  // Favor accuracy while rewarding repeatable calls at the same location.
  accuracyWeight: 0.7,
  consistencyWeight: 0.3,
  // Limit the influence of a crew's score until it has this many taken pitches.
  fullSample: 500,
  // Give score differences more influence in postseason draws.
  postseasonScale: 6,
  // Keep regular rotation closer to an even draw.
  rotationScale: 2,
};

function postseasonRound(phase: unknown, series: unknown) {
  if (phase !== 'postseason') return undefined;
  return String(series).startsWith('semifinal') ? 'semifinal' : 'final';
}

function observedZone(db: DatabaseSync, crewId: string, cutoff: number): UmpireZone | undefined {
  // Recent games describe the zone staff can reasonably observe.
  const rows = db
    .prepare(
      `SELECT zone_evidence FROM umpire_game_audits WHERE crew_id=? AND completed_at<=?
    ORDER BY completed_at DESC,game_id DESC LIMIT 24`,
    )
    .all(crewId, cutoff);
  const edges = { left: [0, 0], right: [0, 0], bottom: [0, 0], top: [0, 0] };
  for (const row of rows) {
    const values = JSON.parse(String(row.zone_evidence)) as ZoneEvidence;
    for (const edge of Object.keys(edges) as (keyof UmpireZone)[]) {
      edges[edge][0]! += values[edge][0];
      edges[edge][1]! += values[edge][1];
    }
  }
  return zoneFromEvidence(edges as ZoneEvidence);
}

export function selectionScores(
  cards: readonly { crewId: string | null; card: UmpireScorecard }[],
) {
  const total = addScorecards(
    cards.filter(({ crewId }) => crewId !== null).map(({ card }) => card),
  );
  const score = (c: UmpireScorecard, fallback: number, consistency: number) =>
    selectionPolicy.accuracyWeight * (c.pitches ? c.correct / c.pitches : fallback) +
    selectionPolicy.consistencyWeight * (c.comparable ? c.consistent / c.comparable : consistency);
  const meanAccuracy = total.pitches ? total.correct / total.pitches : 0.5;
  const meanConsistency = total.comparable ? total.consistent / total.comparable : meanAccuracy;
  const mean =
    selectionPolicy.accuracyWeight * meanAccuracy +
    selectionPolicy.consistencyWeight * meanConsistency;
  const byCrew = new Map<string, UmpireScorecard>();
  for (const { crewId, card } of cards)
    if (crewId)
      byCrew.set(
        crewId,
        addScorecards([...(byCrew.has(crewId) ? [byCrew.get(crewId)!] : []), card]),
      );
  return (id: string, postseason: boolean) => {
    const card = byCrew.get(id);
    const raw = card ? score(card, meanAccuracy, meanConsistency) : mean;
    // Small samples move toward the league mean until 500 pitches are available.
    const confidence = Math.min((card?.pitches ?? 0) / selectionPolicy.fullSample, 1);
    const value = mean + (raw - mean) * confidence;
    const weight = postseason
      ? clamp(1 + selectionPolicy.postseasonScale * (value - mean), 0.25, 2)
      : clamp(1 + selectionPolicy.rotationScale * (value - mean), 0.75, 1.25);
    return { score: card?.pitches ? value : null, comparablePitches: card?.pitches ?? 0, weight };
  };
}

function drawOrder(ids: string[], weight: (id: string) => number, random: () => number) {
  const pool = [...ids],
    result: string[] = [];
  while (pool.length) {
    let remaining = random() * pool.reduce((n, id) => n + weight(id), 0);
    let index = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      remaining -= weight(pool[i]!);
      if (remaining < 0) {
        index = i;
        break;
      }
    }
    result.push(pool.splice(index, 1)[0]!);
  }
  return result;
}

export function freezeUmpire(
  db: DatabaseSync,
  gameId: string,
  seasonId: string,
  cutoff: number,
  fixture: ExhibitionFixture,
): FrozenUmpire {
  const started = db.prepare('SELECT policy FROM umpire_assignments WHERE game_id=?').get(gameId);
  if (started) return JSON.parse(String(started.policy)) as FrozenUmpire;
  const game = db
    .prepare(
      `SELECT g.slate,g.slot,g.phase,g.playoff_series AS series,s.league_id,s.seed
    FROM scheduled_games g JOIN seasons s ON s.id=g.season_id WHERE g.id=? AND g.season_id=?`,
    )
    .get(gameId, seasonId);
  const neutral: FrozenUmpire = {
    version: 1,
    crewId: null,
    chief: 'Neutral crew',
    zone: referenceZone,
    accuracy: 1,
    priorScore: null,
    comparablePitches: 0,
    selection: { weight: 1, reason: 'neutral' },
  };
  if (!game) return neutral;
  const leagueId = String(game.league_id);
  const seed = Number(game.seed);
  const postseason = game.phase === 'postseason';
  const scores = selectionScores(
    readUmpireAudits(db, leagueId, cutoff, postseason ? seasonId : undefined),
  );
  const crews = db
    .prepare('SELECT * FROM umpire_crews WHERE league_id=? ORDER BY id')
    .all(leagueId);
  const unavailable = new Set(
    db
      .prepare(
        `SELECT crew_id FROM umpire_assignments
    WHERE ended_at IS NULL OR (season_id=? AND slate=?)`,
      )
      .all(seasonId, Number(game.slate))
      .map((r) => String(r.crew_id)),
  );
  const available = crews.map((c) => String(c.id)).filter((id) => !unavailable.has(id));
  const round = postseasonRound(game.phase, game.series);
  let roundCrews: string[] | undefined;
  if (round) {
    const saved = db
      .prepare('SELECT crews FROM umpire_round_pools WHERE season_id=? AND round=?')
      .get(seasonId, round);
    // Reserve available manual choices before drawing the rest of the round pool.
    const choices = db
      .prepare(
        `SELECT DISTINCT o.crew_id FROM umpire_overrides o
      JOIN scheduled_games g ON g.id=o.game_id WHERE g.season_id=? AND g.phase='postseason'
      AND CASE WHEN g.playoff_series LIKE 'semifinal%' THEN 'semifinal' ELSE 'final' END=?
      ORDER BY o.crew_id`,
      )
      .all(seasonId, round)
      .map((r) => String(r.crew_id))
      .filter((id) => available.includes(id));
    const drawn = drawOrder(
      available.filter((id) => !choices.includes(id)),
      (id) => scores(id, true).weight,
      randomFor(seed, seasonId + '/' + round + '/umpires'),
    );
    roundCrews = saved
      ? (JSON.parse(String(saved.crews)) as string[])
      : [...choices, ...drawn].slice(0, 4);
  }
  const allowed = crews
    .map((c) => String(c.id))
    .filter((id) => !roundCrews || roundCrews.includes(id));
  const order = drawOrder(
    allowed,
    (id) => scores(id, postseason).weight,
    randomFor(seed, seasonId + '/' + game.slate + '/umpire-rotation'),
  );
  const slate = db
    .prepare(
      `SELECT g.id,o.crew_id FROM scheduled_games g
    LEFT JOIN league_game_runs r ON r.game_id=g.id LEFT JOIN umpire_overrides o ON o.game_id=g.id
    WHERE g.season_id=? AND g.slate=? AND r.game_id IS NULL ORDER BY g.slot`,
    )
    .all(seasonId, Number(game.slate));
  const assigned = new Map<string, string>();
  const free = new Set(available.filter((id) => allowed.includes(id)));
  // Reserve valid manual choices before assigning the remaining games in slot order.
  for (const row of slate) {
    const choice = row.crew_id == null ? undefined : String(row.crew_id);
    if (choice && free.delete(choice)) assigned.set(String(row.id), choice);
  }
  const manual = assigned.get(gameId);
  for (const row of slate) {
    if (assigned.has(String(row.id))) continue;
    const next = order.find((id) => free.has(id));
    if (next) {
      free.delete(next);
      assigned.set(String(row.id), next);
    }
  }
  const id = assigned.get(gameId);
  if (!id) return { ...neutral, ...(round && { postseason: { round, crews: roundCrews! } }) };
  const crew = crews.find((c) => c.id === id)!;
  const stableZone = JSON.parse(String(crew.zone)) as UmpireZone;
  const seasonal = randomFor(seed, seasonId + '/' + id + '/umpire-season');
  // Limit annual zone drift so the crew retains its long-term tendency.
  const shift = () => (seasonal() * 2 - 1) * 0.02;
  const zone: UmpireZone = {
    left: clamp(stableZone.left + shift(), -1.12, -0.88),
    right: clamp(stableZone.right + shift(), 0.88, 1.12),
    bottom: clamp(stableZone.bottom + shift(), -1.12, -0.88),
    top: clamp(stableZone.top + shift(), 0.88, 1.12),
  };
  const score = scores(id, postseason);
  const observed = observedZone(db, id, cutoff);
  const adviceFor = (side: 'away' | 'home') => {
    const team = fixture[side];
    const { batting, pitching, bench } = team.coaching ?? {};
    const acting = bench && (bench.id === team.actingCoachId || bench.id === team.manager?.id);
    const traits = acting ? undefined : bench?.strategy.traits;
    return {
      batting: clamp(((batting?.strength ?? 0.5) - 0.5) * 2 * (batting?.adaptability ?? 0), -1, 1),
      pitching: clamp(
        ((pitching?.strength ?? 0.5) - 0.5) * 2 * (pitching?.adaptability ?? 0),
        -1,
        1,
      ),
      bench: clamp((traits?.staffManagement ?? 0) * (traits?.adaptability ?? 0), -1, 1),
    };
  };
  const advice = { away: adviceFor('away'), home: adviceFor('home') };
  return {
    version: 1,
    crewId: id,
    chief: String(crew.chief),
    zone,
    // Small annual changes leave the crew's base quality intact.
    accuracy: clamp(Number(crew.quality) + (seasonal() * 2 - 1) * 0.015, 0, 1),
    ...(observed && { observedZone: observed }),
    priorScore: score.score,
    comparablePitches: score.comparablePitches,
    advice,
    selection: {
      weight: score.weight,
      reason: manual ? 'manual' : postseason ? 'postseason' : 'rotation',
    },
    ...(round && { postseason: { round, crews: roundCrews! } }),
  };
}
