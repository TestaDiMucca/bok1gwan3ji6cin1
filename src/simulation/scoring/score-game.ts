import { isFieldingError } from '#helpers/fielding-errors';
import type { ExhibitionFixture, ExhibitionTeam } from '#models/exhibition';
import type {
  BattingRole,
  BattingSide,
  GameBoxScore,
  GameLineScore,
  Hit,
  IncidentDetail,
  PitchOutcome,
  PlateAppearanceEvent,
  RunnerPlayEvent,
  TeamBoxScore,
  TeamLineScore,
} from '#models/game-result';
import { isHit } from '#simulation/rules/play-resolution';
import { createEnhancedScoring, type HalfScoringContext } from './enhanced-score.ts';
import {
  createPitchingAppearances,
  type PitcherEntryContext,
} from '#simulation/scoring/pitching/pitching-appearances';
import {
  emptyPitching,
  emptyPitchingDetails,
  recordPitchCredits,
  recordPitchingCredits,
} from '#simulation/scoring/pitching/pitching-credits';
import {
  plateAppearanceCredits,
  type PlateAppearanceScoringContext,
} from './plate-appearance-credits.ts';
import { battingOrder } from '#simulation/rules/assignments';
import { continuousBattingOrder } from '#helpers/game-players';

export type { PlateAppearanceScoringContext } from './plate-appearance-credits.ts';
export type { PitcherEntryContext } from '#simulation/scoring/pitching/pitching-appearances';
export type ScorerVersion = 1 | 2 | 3 | 4 | 5;

function battingLine(playerId: string) {
  return { playerId, atBats: 0, runs: 0, hits: 0, runsBattedIn: 0, walks: 0, strikeouts: 0 };
}

function battingDetails() {
  return { doubles: 0, triples: 0, homeRuns: 0, totalBases: 0 };
}

function startingOrder(team: ExhibitionTeam) {
  const continuous = continuousBattingOrder(team);
  if (continuous)
    return continuous.map(({ player, slot, position }) => ({
      playerId: player.id,
      slot,
      roles: [position] as BattingRole[],
    }));
  return battingOrder(team).flatMap((player, slot) =>
    player ? [{ playerId: player.id, slot, roles: [player.position] as BattingRole[] }] : [],
  );
}

function teamScore(team: ExhibitionTeam, innings: number) {
  const batters = battingOrder(team).flatMap((player) => (player ? [player] : []));
  return {
    ...emptyLine(innings),
    fairContacts: 0,
    groundBalls: 0,
    batting: new Map(batters.map(({ id }) => [id, battingLine(id)])),
    battingDetails: new Map(batters.map(({ id }) => [id, battingDetails()])),
    pitching: emptyPitching(),
    pitchingDetails: emptyPitchingDetails(),
  };
}

type ScoreAccumulator = ReturnType<typeof teamScore>;

function emptyLine(innings: number) {
  return { innings: Array<number | null>(innings).fill(null), runs: 0, hits: 0, errors: 0 };
}

function snapshotLine({ innings, runs, hits, errors }: ScoreAccumulator): TeamLineScore {
  return { innings: [...innings], runs, hits, errors };
}

export function createScorecard(fixture: ExhibitionFixture, version: ScorerVersion = 1) {
  const { regulationInnings: innings } = fixture.rules;
  const teams = { away: teamScore(fixture.away, innings), home: teamScore(fixture.home, innings) };
  const enhanced = version >= 2 ? createEnhancedScoring(fixture, version >= 5) : undefined;
  const appearances = version >= 3 ? createPitchingAppearances(fixture) : undefined;
  const battingOrder =
    version >= 3
      ? { away: startingOrder(fixture.away), home: startingOrder(fixture.home) }
      : undefined;

  function recordPitch(fielding: BattingSide, outcome: PitchOutcome, pitcherId?: string) {
    const team = teams[fielding];
    recordPitchCredits(team.pitching, team.pitchingDetails, outcome);
    appearances?.recordPitch(fielding, outcome, pitcherId);
  }

  function ensureInning(inning: number) {
    while (teams.away.innings.length < inning) {
      teams.away.innings.push(null);
      teams.home.innings.push(null);
    }
  }

  function record(
    play: PlateAppearanceEvent,
    context?: PlateAppearanceScoringContext,
    pitcherId?: string,
  ) {
    ensureInning(play.inning);
    const fielding = play.batting === 'away' ? 'home' : 'away';
    if (enhanced && !context)
      throw new Error('Enhanced scoring needs the states before and after each play.');
    const credits = plateAppearanceCredits(play, enhanced ? context : undefined);
    recordPlay(teams[play.batting], teams[fielding], play, credits);
    if (enhanced && context) {
      enhanced.record(play, context, credits);
      teams[fielding].errors += Number(isFieldingError(play));
      appearances?.record(play, context, credits, pitcherId);
    }
  }

  function recordRunnerPlay(play: RunnerPlayEvent, pitcherId?: string) {
    if (!enhanced) return;
    ensureInning(play.inning);
    const fielding = play.batting === 'away' ? 'home' : 'away';
    teams[play.batting].innings[play.inning - 1] ??= 0;
    teams[fielding].pitching.outs += Number(play.outcome === 'caughtStealing');
    enhanced.recordRunner(play);
    appearances?.recordRunner(play, pitcherId);
  }

  function recordAutomaticOut(
    batting: BattingSide,
    inning: number,
    bases: import('#models/game-result').GamePosition['bases'],
    pitcherId?: string,
  ) {
    ensureInning(inning);
    const fielding = batting === 'away' ? 'home' : 'away';
    teams[batting].innings[inning - 1] ??= 0;
    teams[fielding].pitching.outs++;
    appearances?.recordAutomaticOut(batting, inning, bases, pitcherId);
    enhanced?.recordAutomaticOut({ batting, inning }, bases);
  }

  function recordIncident(
    incident: IncidentDetail,
    basesBefore: import('#models/game-result').GamePosition['bases'],
    basesAfter: import('#models/game-result').GamePosition['bases'],
    scoredPlayerIds: readonly string[],
  ) {
    if (version < 4 || !enhanced || !appearances)
      throw new Error('Incident scoring requires scorer version 4.');
    ensureInning(incident.inning);
    const offense = teams[incident.batting];
    const defense = teams[incident.batting === 'away' ? 'home' : 'away'];
    for (const id of scoredPlayerIds) {
      const runner = offense.batting.get(id);
      if (!runner) throw new Error(`Unknown scoring runner ${id}.`);
      runner.runs++;
    }
    offense.runs += scoredPlayerIds.length;
    offense.innings[incident.inning - 1] =
      (offense.innings[incident.inning - 1] ?? 0) + scoredPlayerIds.length;
    defense.pitching.runs += scoredPlayerIds.length;
    defense.pitching.outs += incident.actions.filter(
      (action) => action.type === 'out' && action.from !== 0,
    ).length;
    defense.errors += Number(
      incident.charge === 'throwingError' || Boolean(incident.throwingError),
    );
    enhanced.recordIncident(incident, scoredPlayerIds);
    appearances.recordIncident(incident, basesBefore, basesAfter, scoredPlayerIds);
  }

  function enterBatter(side: BattingSide, id: string, slot: number, role: BattingRole) {
    const order = battingOrder?.[side];
    if (!order) return;
    const player = order.find(({ playerId }) => playerId === id);
    if (player) {
      if (player.slot !== slot) throw new Error(`Player ${id} cannot change batting slots.`);
      if (!player.roles.includes(role)) player.roles.push(role);
      return;
    }
    order.push({ playerId: id, slot, roles: [role] });
    teams[side].batting.set(id, battingLine(id));
    teams[side].battingDetails.set(id, battingDetails());
    enhanced?.enterBatter(side, id);
  }

  function enterPitcher(side: BattingSide, id: string, context?: PitcherEntryContext) {
    appearances?.enterPitcher(side, id, context);
  }

  function replaceRunner(side: BattingSide, outgoing: string, incoming: string) {
    if (!appearances) return;
    enhanced?.replaceRunner(side, outgoing, incoming);
    appearances.replaceRunner(side, outgoing, incoming);
  }

  function removeRunner(side: BattingSide, runnerId: string) {
    enhanced?.removeRunner(runnerId);
    appearances?.removeRunner(side, runnerId);
  }

  function finishHalf(half: HalfScoringContext) {
    enhanced?.finishHalf(half);
  }

  function lineScore(): GameLineScore {
    return { away: snapshotLine(teams.away), home: snapshotLine(teams.home) };
  }

  function snapshotTeam(side: BattingSide): TeamBoxScore {
    const score = teams[side];
    const extras = enhanced?.teams[side];
    return {
      ...snapshotLine(score),
      fairContacts: score.fairContacts,
      groundBalls: score.groundBalls,
      batting: [...score.batting.values()].map((line) => ({ ...line })),
      pitching: { ...score.pitching },
      details: {
        batting: Object.fromEntries(
          [...score.battingDetails].map(([id, line]) => [
            id,
            { ...line, ...extras?.batting.get(id) },
          ]),
        ),
        pitching: { ...score.pitchingDetails, ...extras?.pitching },
        ...(extras && {
          scoringVersion: version >= 5 ? 5 : version === 4 ? 4 : version === 3 ? 3 : 2,
          risp: { ...extras.risp },
          leftOnBase: extras.leftOnBase,
        }),
      },
      ...(appearances && { pitchingAppearances: appearances.snapshot(side) }),
      ...(battingOrder && {
        battingOrder: [...battingOrder[side]]
          .sort((a, b) => a.slot - b.slot)
          .map(({ roles, ...player }) => ({
            ...player,
            roles: [...roles],
          })),
      }),
    };
  }

  function boxScore(): GameBoxScore {
    return { away: snapshotTeam('away'), home: snapshotTeam('home') };
  }

  return {
    recordPitch,
    record,
    recordRunnerPlay,
    recordAutomaticOut,
    recordIncident,
    enterBatter,
    enterPitcher,
    replaceRunner,
    removeRunner,
    finishHalf,
    lineScore,
    boxScore,
  };
}

function recordPlay(
  offense: ScoreAccumulator,
  defense: ScoreAccumulator,
  play: PlateAppearanceEvent,
  credits: ReturnType<typeof plateAppearanceCredits>,
) {
  const batterId =
    play.outcome === 'strikeout' ? (play.strikeoutBatterId ?? play.batterId) : play.batterId;
  const batter = offense.batting.get(batterId);
  if (!batter) throw new Error(`Unknown batter ${batterId}.`);

  const { atBats, hits, walks, strikeouts, runs, runsBattedIn } = credits;
  const inningIndex = play.inning - 1;

  batter.atBats += atBats;
  batter.hits += hits;
  batter.walks += walks;
  batter.strikeouts += strikeouts;
  batter.runsBattedIn += runsBattedIn;

  for (const id of play.scoredPlayerIds) {
    const runner = offense.batting.get(id);
    if (!runner) throw new Error(`Unknown scoring runner ${id}.`);
    runner.runs++;
  }

  offense.runs += runs;
  offense.hits += hits;
  if (play.contact && play.outcome !== 'foulOut' && !play.contact.foul) offense.fairContacts++;
  if (play.contact?.kind === 'groundBall') offense.groundBalls++;
  offense.innings[inningIndex] = (offense.innings[inningIndex] ?? 0) + runs;
  recordPitchingCredits(defense.pitching, defense.pitchingDetails, play, credits);
  defense.pitching.runs += runs;
  recordExtraBases(offense, play);
}

const basesByHit: Record<Hit, number> = { single: 1, double: 2, triple: 3, homeRun: 4 };

function recordExtraBases(offense: ScoreAccumulator, { batterId, outcome }: PlateAppearanceEvent) {
  if (!isHit(outcome)) return;
  const batter = offense.battingDetails.get(batterId)!;
  batter.totalBases += basesByHit[outcome];
  batter.doubles += Number(outcome === 'double');
  batter.triples += Number(outcome === 'triple');
  batter.homeRuns += Number(outcome === 'homeRun');
}
