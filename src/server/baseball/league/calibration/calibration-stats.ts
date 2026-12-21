import { createCalibrationDistributions } from './calibration-distributions.ts';
import {
  calibrationEventCounts,
  recordCalibrationEvent,
  type CalibrationEventCounts,
} from './calibration-events.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionTeam } from '#models/exhibition';
import type {
  BattingSide,
  GameBoxScore,
  GameEvent,
  PlayOutcome,
  TeamBoxScore,
} from '#models/game-result';
import { createPlayback, type FrozenGame } from '#server/baseball/simulation/games/playback';
import { isHit } from '#simulation/rules/play-resolution';
import { createPitchDiagnostics } from './pitch-diagnostics.ts';
import type { GamePosition } from '#models/game-result';

const sides = ['away', 'home'] as const;
const average = (value: number, count: number) =>
  count > 0 ? Number((value / count).toFixed(3)) : null;

function totals() {
  return {
    runs: 0,
    hits: 0,
    doubles: 0,
    triples: 0,
    atBats: 0,
    homeRuns: 0,
    hitByPitch: 0,
    wildPitches: 0,
    strikeouts: 0,
    walks: 0,
    pa: 0,
    benchPa: 0,
    starterOuts: 0,
    starts: 0,
    sixInnings: 0,
    starterPitches: 0,
    shortRestStarts: 0,
    reliefOutings: 0,
    repeatRelief: 0,
    pinchHits: 0,
    reliefPinchHits: 0,
    doubleSwitches: 0,
    lineupComparisons: 0,
    newBatters: 0,
    sameNineOrderChanges: 0,
    injuries: 0,
    forfeits: 0,
    starterBatting: pitcherBatting(),
    reliefBatting: pitcherBatting(),
    lateReliefPA: 0,
    lateReliefPinchHits: 0,
  };
}

type Totals = ReturnType<typeof totals>;
type Club = {
  lineup: string[];
  lastStarts: Map<string, number>;
  games: number;
  relief: Set<string>;
  catcher: Map<string, number>;
  dh: Map<string, number>;
};
export type CalibrationRow = {
  inputs: string;
  managerMoves: string | null;
  box: string;
  homers: string;
  counts_stats: number;
  forfeiting_side: string | null;
  metrics?: string;
};

export function summarizeCalibration(db: DatabaseSync, pitchDiagnostics = false, stored = false) {
  const rows = db
    .prepare(
      `SELECT run.inputs, r.box_score AS box, r.home_runs_by_batter AS homers, r.counts_stats, r.forfeiting_side, r.manager_moves AS managerMoves${stored ? ', m.metrics' : ''}
    FROM league_game_results r JOIN league_game_runs run ON run.game_id=r.game_id
    JOIN scheduled_games g ON g.id=r.game_id ${stored ? 'LEFT JOIN calibration_game_metrics m ON m.game_id=r.game_id' : ''}
    WHERE g.phase='regular' ORDER BY g.slate,g.slot,g.id`,
    )
    .iterate() as Iterable<CalibrationRow>;
  return summarizeCalibrationRows(db, rows, pitchDiagnostics, stored);
}

export function summarizeCalibrationRows(
  db: DatabaseSync,
  rows: Iterable<CalibrationRow>,
  pitchDiagnostics = false,
  stored = false,
) {
  const stats = totals();
  const eventCounts = calibrationEventCounts();
  const diagnostics = pitchDiagnostics ? createPitchDiagnostics() : undefined;
  const populations = createCalibrationDistributions();
  const clubs = new Map<string, Club>();
  let games = 0;
  let countedGames = 0;
  for (const row of rows) {
    games++;
    if (row.forfeiting_side) stats.forfeits++;
    if (!row.counts_stats) continue;
    countedGames++;
    const frozen = JSON.parse(row.inputs) as FrozenGame;
    const box = JSON.parse(row.box) as GameBoxScore;
    for (const side of sides) {
      const team = frozen.fixture[side];
      const club = clubs.get(team.id) ?? {
        lineup: [],
        lastStarts: new Map(),
        games: 0,
        relief: new Set(),
        catcher: new Map(),
        dh: new Map(),
      };
      clubs.set(team.id, club);
      recordCard(stats, club, team);
      recordBox(stats, club, team, box[side]);
    }
    stats.homeRuns += Object.values(JSON.parse(row.homers) as Record<string, number>).reduce(
      (sum, value) => sum + value,
      0,
    );
    populations.record(
      frozen,
      box,
      JSON.parse(row.homers) as Record<string, number>,
      row.managerMoves
        ? JSON.parse(row.managerMoves)
        : {
            away: { openingChanges: 0, tacticalMoves: 0, substitutions: 0, mandatoryChanges: 0 },
            home: { openingChanges: 0, tacticalMoves: 0, substitutions: 0, mandatoryChanges: 0 },
          },
    );
    const metrics = stored
      ? parseMetrics(row.metrics)
      : replayCalibrationGame(frozen, pitchDiagnostics);
    mergeMetrics(stats, eventCounts, diagnostics, metrics);
  }
  const clubGames = 2 * countedGames;
  return {
    ...(diagnostics && { pitchDiagnostics: diagnostics.report() }),
    ...(diagnostics && {
      sample: {
        clubGames,
        plateAppearances: stats.pa,
        runs: stats.runs,
        hits: stats.hits,
        doubles: stats.doubles,
        triples: stats.triples,
        homeRuns: stats.homeRuns,
        strikeouts: stats.strikeouts,
        walks: stats.walks,
        hitByPitch: stats.hitByPitch,
        wildPitches: stats.wildPitches,
        pitches: eventCounts.pitches,
        fairContacts: eventCounts.fairContacts,
        groundBalls: eventCounts.groundBalls,
      },
    }),
    games,
    raw: {
      countedGames,
      clubGames,
      plateAppearances: stats.pa,
      runs: stats.runs,
      hits: stats.hits,
      atBats: stats.atBats,
      doubles: stats.doubles,
      triples: stats.triples,
      homeRuns: stats.homeRuns,
      strikeouts: stats.strikeouts,
      walks: stats.walks,
      hitByPitch: stats.hitByPitch,
      ...eventCounts,
    },
    groundBallRate: average(eventCounts.groundBalls, eventCounts.fairContacts),
    rispAverage: average(eventCounts.rispHits, eventCounts.rispAtBats),
    steals: {
      opportunities: eventCounts.takenPitchStealOpportunities,
      attempts: eventCounts.stealAttempts,
      primaryAttempts: eventCounts.stealAttempts - eventCounts.stealSecondFollowers,
      attemptsPerOpportunity: average(
        eventCounts.stealAttempts - eventCounts.stealSecondFollowers,
        eventCounts.takenPitchStealOpportunities,
      ),
      successRate: average(eventCounts.stolenBases, eventCounts.stealAttempts),
    },
    knuckleballRate: average(eventCounts.knuckleballs, eventCounts.pitches),
    differentiationMetrics: populations.report(db),
    forfeits: stats.forfeits,
    injuries: stats.injuries,
    inGameInjuries: stats.injuries,
    runsPerClubGame: average(stats.runs, clubGames),
    avg: average(stats.hits, stats.atBats),
    strikeoutRate: average(stats.strikeouts, stats.pa),
    walkRate: average(stats.walks, stats.pa),
    homeRunRate: average(stats.homeRuns, stats.pa),
    hitMix: {
      singles: average(stats.hits - stats.doubles - stats.triples - stats.homeRuns, stats.hits),
      doubles: average(stats.doubles, stats.hits),
      triples: average(stats.triples, stats.hits),
      homeRuns: average(stats.homeRuns, stats.hits),
    },
    newStartersPerClubGame: average(stats.newBatters, stats.lineupComparisons),
    sameNineOrderChanges: stats.sameNineOrderChanges,
    primaryCatcherStartShare: topShare(clubs, 'catcher'),
    primaryDhStartShare: topShare(clubs, 'dh'),
    benchPaShare: average(stats.benchPa, stats.pa),
    starterInnings: average(stats.starterOuts, 3 * stats.starts),
    sixInningsShare: average(stats.sixInnings, stats.starts),
    starterPitches: average(stats.starterPitches, stats.starts),
    shortRestStarts: stats.shortRestStarts,
    consecutiveReliefShare: average(stats.repeatRelief, stats.reliefOutings),
    pitcherPA: stats.starterBatting.pa + stats.reliefBatting.pa,
    starterBatting: pitcherRates(stats.starterBatting),
    reliefBatting: pitcherRates(stats.reliefBatting),
    lateReliefPHShare: average(
      stats.lateReliefPinchHits,
      stats.lateReliefPinchHits + stats.lateReliefPA,
    ),
    pinchHits: stats.pinchHits,
    reliefPinchHits: stats.reliefPinchHits,
    doubleSwitches: stats.doubleSwitches,
  };
}

function recordCard(stats: Totals, club: Club, team: ExhibitionTeam) {
  const batting = team.lineup.filter(({ position }) => position !== 'P');
  const order = batting.map(({ id }) => id);
  if (club.lineup.length) {
    const added = order.filter((id) => !club.lineup.includes(id)).length;
    stats.lineupComparisons++;
    stats.newBatters += added;
    if (added === 0 && order.some((id, index) => id !== club.lineup[index]))
      stats.sameNineOrderChanges++;
  }
  club.lineup = order;
  club.games++;
  for (const [position, counter] of [
    ['C', club.catcher],
    ['DH', club.dh],
  ] as const) {
    const player = batting.find((batter) => batter.position === position);
    if (player) counter.set(player.id, (counter.get(player.id) ?? 0) + 1);
  }
  const starter = team.startingPitcher.id;
  const previous = club.lastStarts.get(starter);
  if (previous !== undefined && club.games - previous < 5) stats.shortRestStarts++;
  club.lastStarts.set(starter, club.games);
}

function recordBox(stats: Totals, club: Club, team: ExhibitionTeam, box: TeamBoxScore) {
  stats.runs += box.runs;
  stats.hitByPitch += Object.values(box.details?.batting ?? {}).reduce(
    (total, batter) => total + (batter.hitByPitch ?? 0),
    0,
  );
  stats.wildPitches += box.details?.pitching.wildPitches ?? 0;
  const opening = new Set(team.lineup.map(({ id }) => id));
  const pitchers = new Set(
    box.battingOrder?.filter(({ roles }) => roles.includes('P')).map(({ playerId }) => playerId),
  );
  for (const batter of box.batting) {
    const pa = box.details?.batting[batter.playerId]?.plateAppearances ?? 0;
    stats.pa += pa;
    stats.atBats += batter.atBats;
    stats.hits += batter.hits;
    recordHitMix(stats, box, batter.playerId);
    stats.strikeouts += batter.strikeouts;
    stats.walks += batter.walks;
    if (!opening.has(batter.playerId) && !pitchers.has(batter.playerId)) stats.benchPa += pa;
  }
  const relief = new Set<string>();
  for (const appearance of box.pitchingAppearances ?? []) {
    if (appearance.started) {
      stats.starts++;
      stats.starterOuts += appearance.outs;
      stats.starterPitches += appearance.pitches;
      stats.sixInnings += Number(appearance.outs >= 18);
    } else {
      stats.reliefOutings++;
      stats.repeatRelief += Number(club.relief.has(appearance.playerId));
      relief.add(appearance.playerId);
    }
  }
  club.relief = relief;
}

function recordHitMix(stats: Totals, box: TeamBoxScore, playerId: string) {
  const details = box.details?.batting[playerId];
  stats.doubles += details?.doubles ?? 0;
  stats.triples += details?.triples ?? 0;
}

const moveKeys = [
  'injuries',
  'pinchHits',
  'reliefPinchHits',
  'doubleSwitches',
  'lateReliefPA',
  'lateReliefPinchHits',
] as const;

export function createCalibrationGameTracker(frozen: FrozenGame, pitchDiagnostics: boolean) {
  const stats = totals();
  const counts = calibrationEventCounts();
  const diagnostics = pitchDiagnostics ? createPitchDiagnostics() : undefined;
  const starters = {
    away: frozen.fixture.away.startingPitcher.id,
    home: frozen.fixture.home.startingPitcher.id,
  };
  const active = { ...starters };
  function record(event: GameEvent, before: GamePosition) {
    recordCalibrationEvent(counts, before, event, frozen.fixture[event.batting]);
    diagnostics?.recordContact(event);
    stats.injuries += event.injuries?.length ?? 0;
    const late =
      event.inning >= frozen.fixture.rules.regulationInnings - 3 &&
      Math.abs(before.runs.home - before.runs.away) <= 4;
    recordSubstitutions(stats, event.substitutions, active, starters, late);
    const play = event.play;
    if (!play || play.batterId !== active[play.batting]) return;
    const asStarter = play.batterId === starters[play.batting];
    if (!asStarter && late) stats.lateReliefPA++;
    recordPitcherBatting(asStarter ? stats.starterBatting : stats.reliefBatting, play.outcome);
  }
  function finish() {
    const moves = Object.fromEntries(moveKeys.map((key) => [key, stats[key]])) as Pick<
      Totals,
      (typeof moveKeys)[number]
    >;
    return {
      events: counts,
      moves,
      starterBatting: stats.starterBatting,
      reliefBatting: stats.reliefBatting,
      diagnostics: diagnostics?.report(),
    };
  }
  return { record, onPitchDecision: diagnostics?.record, finish };
}

type GameMetrics = ReturnType<ReturnType<typeof createCalibrationGameTracker>['finish']>;

function parseMetrics(value: string | undefined): GameMetrics {
  if (!value) throw new Error('A completed game has no saved calibration metrics.');
  return JSON.parse(value) as GameMetrics;
}

export function replayCalibrationGame(
  frozen: FrozenGame,
  pitchDiagnostics: boolean,
  expected?: { id: string; box: string; homers: string },
) {
  const tracker = createCalibrationGameTracker(frozen, pitchDiagnostics);
  const replay = createPlayback(frozen, { onPitchDecision: tracker.onPitchDecision });
  while (replay.snapshot().status === 'playing') {
    const before = replay.snapshot().position;
    const event = replay.advance();
    if (event) tracker.record(event, before);
  }
  const final = replay.snapshot();
  if (expected && final.status === 'final') {
    const box = JSON.parse(expected.box) as GameBoxScore;
    const homers: Record<string, number> = {};
    for (const play of final.result.plays)
      if (play.outcome === 'homeRun') homers[play.batterId] = (homers[play.batterId] ?? 0) + 1;
    if (
      JSON.stringify([final.result.away, final.result.home]) !==
        JSON.stringify([box.away, box.home]) ||
      JSON.stringify(homers) !== expected.homers
    )
      throw new Error(`Calibration score replay differs for ${expected.id}.`);
  }
  return tracker.finish();
}

function mergeMetrics(
  stats: Totals,
  events: CalibrationEventCounts,
  diagnostics: ReturnType<typeof createPitchDiagnostics> | undefined,
  metrics: GameMetrics,
) {
  for (const key of Object.keys(events) as (keyof CalibrationEventCounts)[])
    events[key] += metrics.events[key] ?? 0;
  for (const key of moveKeys) stats[key] += metrics.moves[key];
  for (const side of ['starterBatting', 'reliefBatting'] as const)
    for (const key of Object.keys(stats[side]) as (keyof PitcherBatting)[])
      stats[side][key] += metrics[side][key];
  if (diagnostics && metrics.diagnostics) diagnostics.merge(metrics.diagnostics);
}

function recordSubstitutions(
  stats: Totals,
  changes: GameEvent['substitutions'],
  active: Record<BattingSide, string>,
  starters: Record<BattingSide, string>,
  late: boolean,
) {
  for (const { team, position, incomingId, outgoingId, reason } of changes ?? []) {
    if (position === 'P') {
      active[team] = incomingId;
      stats.doubleSwitches += Number(reason === 'doubleSwitch');
    }
    if (position !== 'PH') continue;
    stats.pinchHits++;
    if (outgoingId === active[team] && outgoingId !== starters[team]) {
      stats.reliefPinchHits++;
      stats.lateReliefPinchHits += Number(late);
    }
  }
}

function pitcherBatting() {
  return { pa: 0, ab: 0, h: 0, bb: 0, hbp: 0, sf: 0, tb: 0, k: 0 };
}
type PitcherBatting = ReturnType<typeof pitcherBatting>;
const hitBases = { single: 1, double: 2, triple: 3, homeRun: 4 } as const;

function recordPitcherBatting(line: PitcherBatting, outcome: PlayOutcome) {
  line.pa++;
  line.ab += Number(
    outcome !== 'walk' &&
      outcome !== 'hitByPitch' &&
      outcome !== 'sacrificeFly' &&
      outcome !== 'sacrificeBunt',
  );
  line.bb += Number(outcome === 'walk');
  line.hbp += Number(outcome === 'hitByPitch');
  line.sf += Number(outcome === 'sacrificeFly');
  line.k += Number(outcome === 'strikeout');
  if (!isHit(outcome)) return;
  line.h++;
  line.tb += hitBases[outcome];
}

function pitcherRates(line: PitcherBatting) {
  return {
    pa: line.pa,
    avg: average(line.h, line.ab),
    obp: average(line.h + line.bb + line.hbp, line.ab + line.bb + line.hbp + line.sf),
    slg: average(line.tb, line.ab),
    strikeoutRate: average(line.k, line.pa),
  };
}

function topShare(clubs: Map<string, Club>, position: 'catcher' | 'dh') {
  let top = 0;
  let total = 0;
  for (const club of clubs.values()) {
    const counts = [...club[position].values()];
    top += Math.max(0, ...counts);
    total += counts.reduce((sum, value) => sum + value, 0);
  }
  return average(top, total);
}
