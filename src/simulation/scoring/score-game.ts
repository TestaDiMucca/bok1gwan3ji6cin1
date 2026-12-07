import type { ExhibitionFixture, ExhibitionTeam } from '#models/exhibition';
import type { BattingSide, GameBoxScore, GameLineScore, Hit, PitchOutcome, PlateAppearanceEvent, RunnerPlayEvent, TeamBoxScore, TeamLineScore } from '#models/game-result';
import { isHit } from '#simulation/rules/play-resolution';
import { createEnhancedScoring, type HalfScoringContext } from './enhanced-score.ts';
import { plateAppearanceCredits, type PlateAppearanceScoringContext } from './plate-appearance-credits.ts';

export type { PlateAppearanceScoringContext } from './plate-appearance-credits.ts';
export type ScorerVersion = 1 | 2;

function battingLine(playerId: string) {
  return { playerId, atBats: 0, runs: 0, hits: 0, runsBattedIn: 0, walks: 0, strikeouts: 0 };
}

function teamScore(team: ExhibitionTeam, innings: number) {
  return {
    ...emptyLine(innings),
    fairContacts: 0,
    groundBalls: 0,
    batting: new Map(team.lineup.map(({ id }) => [id, battingLine(id)])),
    battingDetails: new Map(team.lineup.map(({ id }) => [id, { doubles: 0, triples: 0, homeRuns: 0, totalBases: 0 }])),
    pitching: { outs: 0, hits: 0, runs: 0, walks: 0, strikeouts: 0, pitches: 0 },
    pitchingDetails: { strikes: 0, battersFaced: 0, homeRunsAllowed: 0, groundOuts: 0, airOuts: 0 },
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
  const enhanced = version === 2 ? createEnhancedScoring(fixture) : undefined;

  function recordPitch(fielding: BattingSide, outcome: PitchOutcome) {
    const team = teams[fielding];
    team.pitching.pitches++;
    team.pitchingDetails.strikes += Number(outcome !== 'ball' && outcome !== 'hitByPitch');
  }

  function ensureInning(inning: number) {
    while (teams.away.innings.length < inning) {
      teams.away.innings.push(null);
      teams.home.innings.push(null);
    }
  }

  function record(play: PlateAppearanceEvent, context?: PlateAppearanceScoringContext) {
    ensureInning(play.inning);
    const fielding = play.batting === 'away' ? 'home' : 'away';
    if (enhanced && !context) throw new Error('Enhanced scoring needs the states before and after each play.');
    const credits = plateAppearanceCredits(play, enhanced ? context : undefined);
    recordPlay(teams[play.batting], teams[fielding], play, credits);
    if (enhanced && context) {
      enhanced.record(play, context, credits);
      teams[fielding].errors += Number(play.outcome === 'reachedOnError');
    }
  }

  function recordRunnerPlay(play: RunnerPlayEvent) {
    if (!enhanced) return;
    ensureInning(play.inning);
    const fielding = play.batting === 'away' ? 'home' : 'away';
    teams[play.batting].innings[play.inning - 1] ??= 0;
    teams[fielding].pitching.outs += Number(play.outcome === 'caughtStealing');
    enhanced.recordRunner(play);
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
        batting: Object.fromEntries([...score.battingDetails].map(([id, line]) => [id, { ...line, ...extras?.batting.get(id) }])),
        pitching: { ...score.pitchingDetails, ...extras?.pitching },
        ...(extras && { scoringVersion: 2, risp: { ...extras.risp }, leftOnBase: extras.leftOnBase }),
      },
    };
  }

  function boxScore(): GameBoxScore {
    return { away: snapshotTeam('away'), home: snapshotTeam('home') };
  }

  return { recordPitch, record, recordRunnerPlay, finishHalf, lineScore, boxScore };
}

function recordPlay(
  offense: ScoreAccumulator, defense: ScoreAccumulator, play: PlateAppearanceEvent, credits: ReturnType<typeof plateAppearanceCredits>,
) {
  const batter = offense.batting.get(play.batterId);
  if (!batter) throw new Error(`Unknown batter ${play.batterId}.`);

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
  if (play.contact) offense.fairContacts++;
  if (play.contact?.kind === 'groundBall') offense.groundBalls++;
  offense.innings[inningIndex] = (offense.innings[inningIndex] ?? 0) + runs;
  defense.pitching.outs += play.outsRecorded;
  defense.pitching.hits += hits;
  defense.pitching.walks += walks;
  defense.pitching.strikeouts += strikeouts;
  defense.pitching.runs += runs;
  recordDetails(offense, defense, play);
}

const basesByHit: Record<Hit, number> = { single: 1, double: 2, triple: 3, homeRun: 4 };
const airOutcomes = new Set(['flyout', 'lineout', 'popout', 'sacrificeFly']);

function recordDetails(offense: ScoreAccumulator, defense: ScoreAccumulator, { batterId, outcome, outsRecorded, contact }: PlateAppearanceEvent) {
  defense.pitchingDetails.battersFaced++;
  if (outcome === 'groundout' || outcome === 'doublePlay' || outcome === 'sacrificeBunt'
    || (outcome === 'fieldersChoice' && contact?.kind === 'groundBall')) {
    defense.pitchingDetails.groundOuts += Number(outsRecorded > 0);
  }
  if (airOutcomes.has(outcome)) defense.pitchingDetails.airOuts += outsRecorded;
  if (!isHit(outcome)) return;
  const batter = offense.battingDetails.get(batterId)!;
  batter.totalBases += basesByHit[outcome];
  batter.doubles += Number(outcome === 'double');
  batter.triples += Number(outcome === 'triple');
  batter.homeRuns += Number(outcome === 'homeRun');
  defense.pitchingDetails.homeRunsAllowed += Number(outcome === 'homeRun');
}
