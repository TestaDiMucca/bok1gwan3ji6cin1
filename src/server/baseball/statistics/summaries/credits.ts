import type { TeamBoxScore, PitchingDecisions } from '#models/game-result';
import { gameCredits } from '#server/baseball/league/stats/career/career-totals';
import { recordForAppearance } from '#helpers/statistics/pitcher-record';
import { addMetrics, emptySummary, type SummaryPayload } from './summary-model.ts';

export interface CreditContext {
  engine: number;
  homers: Record<string, number>;
  opponentHomers: number;
  starter: string;
  decisions?: PitchingDecisions;
  grandSlams?: ReadonlyMap<string, number>;
}

export function playerSummary(
  box: TeamBoxScore,
  id: string,
  context: CreditContext,
  positions?: ReadonlySet<string>,
): SummaryPayload {
  const result = emptySummary();
  const credits = gameCredits(box, id, context.starter, {
    engine: context.engine,
    homers: context.homers[id] ?? 0,
    homeRunsAllowed: context.opponentHomers,
  });
  const b = credits.batting;
  addMetrics(
    result.batting,
    result.battingMissing,
    b
      ? {
          g: 1,
          pa: b.plateAppearances,
          ab: b.atBats,
          r: b.runs,
          h: b.hits,
          doubles: b.doubles,
          triples: b.triples,
          hr: b.homeRuns,
          ...(context.grandSlams && { grandSlams: context.grandSlams.get(id) ?? 0 }),
          rbi: b.runsBattedIn,
          bb: b.walks,
          so: b.strikeouts,
          sb: b.stolenBases,
          cs: b.caughtStealing,
          hbp: b.hitByPitch,
          tb: b.totalBases,
          sf: b.sacrificeFlies,
          sh: b.sacrificeBunts,
          ibb: b.intentionalWalks,
          gidp: b.groundedIntoDoublePlay,
        }
      : {
          g: 0,
          pa: 0,
          ab: 0,
          r: 0,
          h: 0,
          doubles: 0,
          triples: 0,
          hr: 0,
          rbi: 0,
          bb: 0,
          so: 0,
          sb: 0,
          cs: 0,
          hbp: 0,
          tb: 0,
          sf: 0,
          sh: 0,
          ibb: 0,
          gidp: 0,
        },
  );
  const p = credits.pitching;
  if (p && (!positions || positions.has('P'))) {
    addMetrics(result.pitching, result.pitchingMissing, {
      g: 1,
      gs: p.starts,
      outs: p.outs,
      h: p.hits,
      r: p.runs,
      er: p.earnedRuns,
      hr: p.homeRunsAllowed,
      bb: p.walks,
      so: p.strikeouts,
      hbp: p.hitBatters,
      wp: p.wildPitches,
      bk: p.balks,
      pitches: p.pitches,
      bf: p.battersFaced,
      strikes: p.strikes,
      go: p.groundOuts,
      ao: p.airOuts,
      pickoffs: p.pickoffs,
    });
    const record = context.decisions ? recordForAppearance(context.decisions, id) : undefined;
    addMetrics(result.pitching, result.pitchingMissing, {
      w: record?.wins,
      l: record?.losses,
      sv: record?.saves,
      hld: record?.holds,
    });
  }
  return result;
}

export function teamSummary(
  box: TeamBoxScore,
  context: CreditContext,
  won: boolean,
  lost: boolean,
): SummaryPayload {
  const result = emptySummary();
  for (const { playerId } of box.batting) {
    const player = playerSummary(box, playerId, context);
    addMetrics(result.batting, result.battingMissing, player.batting);
    addMetrics(result.battingMissing, {}, player.battingMissing);
  }
  result.batting.g = 1;
  result.batting.r = box.runs;
  result.batting.h = box.hits;
  const p = box.pitching;
  const d = box.details?.pitching;
  addMetrics(result.pitching, result.pitchingMissing, {
    g: 1,
    gs: 1,
    w: Number(won),
    l: Number(lost),
    outs: p.outs,
    h: p.hits,
    r: p.runs,
    er: d?.earnedRuns ?? (context.engine <= 2 ? p.runs : null),
    hr: d?.homeRunsAllowed ?? context.opponentHomers,
    bb: p.walks,
    so: p.strikeouts,
    pitches: p.pitches,
    hbp: d?.hitBatters ?? (context.engine <= 2 ? 0 : null),
    bf: d?.battersFaced,
    strikes: d?.strikes,
    go: d?.groundOuts,
    ao: d?.airOuts,
  });
  teamIncidents(result, box);
  teamDecisions(result, box, context);
  return result;
}

function teamIncidents(result: SummaryPayload, box: TeamBoxScore) {
  const available = (box.details?.scoringVersion ?? 0) >= 4;
  const details = box.details?.pitching;
  addMetrics(result.pitching, result.pitchingMissing, {
    wp: available ? (details?.wildPitches ?? 0) : null,
    bk: available ? (details?.balks ?? 0) : null,
    pickoffs: available ? (details?.pickoffs ?? 0) : null,
  });
}

function teamDecisions(result: SummaryPayload, box: TeamBoxScore, context: CreditContext) {
  const ids = new Set(pitcherIds(box, context.starter));
  const decisions = context.decisions;
  addMetrics(result.pitching, result.pitchingMissing, {
    sv: decisions
      ? Number(Boolean(decisions.savePitcherId && ids.has(decisions.savePitcherId)))
      : null,
    hld: decisions ? decisions.holdPitcherIds.filter((id) => ids.has(id)).length : null,
  });
}

function pitcherIds(box: TeamBoxScore, starter: string): string[] {
  return box.pitchingAppearances?.map(({ playerId }) => playerId) ?? [starter];
}
