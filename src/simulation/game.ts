import { seededRandom, type Random } from '#helpers/random';
import type { ExhibitionFixture } from '#models/exhibition';
import type {
  GamePitchEvent,
  GamePosition,
  GameResult,
  PitchEvent,
  PlateAppearanceEvent,
  PlayOutcome,
} from '#models/game-result';
import { chooseAdvancement } from '#simulation/decisions/advancement';
import { respondToPitch } from '#simulation/decisions/pitch-contact/batting/batting';
import { resolveContact } from '#simulation/decisions/pitch-contact/contact-geometry';
import { selectFairBall, type FairBallBias } from '#simulation/decisions/pitch-contact/fair-ball';
import {
  advancedFielding,
  chooseGroundBallPlan,
  defensiveTouches,
} from '#simulation/decisions/defense/fielding';
import { matchupEffects } from '#simulation/decisions/pitch-contact/matchup';
import { selectPitch, type PitchingMatchup } from '#simulation/decisions/pitch-contact/pitching';
import type { SimulationTuning } from '#simulation/models/tuning';
import { resolveAdvancedPlay } from '#simulation/rules/advanced-plays';
import { advanceCount } from '#simulation/rules/count';
import { applyPlay, openingState, type GameState } from '#simulation/rules/game-flow';
import { resolvePlay, runnerMoves } from '#simulation/rules/play-resolution';
import { createScorecard, type ScorerVersion } from '#simulation/scoring/score-game';
import { activeFielders } from '#simulation/rules/substitutions/active-clubs';
import {
  emptyCount,
  pitchLimit,
  positionAt,
  type GameFrame,
  type GameTermination,
} from '#simulation/models/game-frame';
import { playGameV3, type GameOptions } from './game-v3.ts';
import { batterAt } from '#simulation/rules/assignments';

const contactSeedOffset = 1;

export type SimulationEngine = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export function isSimulationEngine(value: unknown): value is SimulationEngine {
  return (
    value === 1 ||
    value === 2 ||
    value === 3 ||
    value === 4 ||
    value === 5 ||
    value === 6 ||
    value === 7 ||
    value === 8 ||
    value === 9
  );
}

export function openingPosition(
  fixture: ExhibitionFixture,
  engine: SimulationEngine = 1,
): GamePosition {
  const position = positionAt(openingState, emptyCount, fixture);
  return engine >= 5 ? { ...position, fielders: activeFielders(fixture.home) } : position;
}

export function defaultScorer(engine: SimulationEngine): ScorerVersion {
  if (engine >= 9) return 5;
  if (engine >= 8) return 4;
  if (engine >= 5) return 3;
  return engine >= 3 ? 2 : 1;
}

export function simulateGame(
  fixture: ExhibitionFixture,
  pitchers: PitchingMatchup,
  tuning: SimulationTuning,
  engine: SimulationEngine = 1,
  options?: GameOptions,
): GameResult {
  const game = playGame(fixture, pitchers, tuning, engine, undefined, options);
  for (let next = game.next(); ; next = game.next()) {
    if (next.done) {
      if (next.value) return next.value.result;
      break;
    }
    if (next.value.result) return next.value.result;
  }
  throw new Error('The game ended without a final score.');
}

export function* playGame(
  fixture: ExhibitionFixture,
  pitchers: PitchingMatchup,
  tuning: SimulationTuning,
  engine: SimulationEngine = 1,
  scorerVersion: ScorerVersion = defaultScorer(engine),
  options?: GameOptions,
): Generator<GameFrame, GameTermination | void> {
  if (engine !== 1 && engine !== 2) {
    const pitcherBatting = enhancedPitcherBatting(fixture, tuning, engine, scorerVersion);
    const firstBaseCarryDistance =
      engine >= 6 ? tuning.v3?.range.ground.firstBaseCarryDistance : undefined;
    return yield* playGameV3(
      fixture,
      pitchers,
      tuning,
      scorerVersion,
      pitcherBatting,
      engine >= 5 ? tuning.staff : undefined,
      firstBaseCarryDistance,
      engine >= 7
        ? {
            ...options,
            emergency: true,
            fielding: true,
            incidents: engine >= 8,
            intentionalWalk: engine >= 9,
          }
        : undefined,
    );
  }
  yield* playLegacyGame(fixture, pitchers, tuning, engine);
}

/**
 *
 */
function enhancedPitcherBatting(
  fixture: ExhibitionFixture,
  tuning: SimulationTuning,
  engine: SimulationEngine,
  scorerVersion: ScorerVersion,
) {
  const pitcherBats = engine >= 4 && !fixture.rules.designatedHitter;
  const pitcherBatting = pitcherBats || engine >= 7 ? tuning.pitcherBatting : undefined;
  if (pitcherBats) validateNonDhGame(fixture, pitcherBatting);
  if (engine >= 5 && (!tuning.staff || scorerVersion !== (engine >= 9 ? 5 : engine >= 8 ? 4 : 3)))
    throw new Error(`Simulation engine ${engine} requires staff tuning and its matching scorer.`);
  return pitcherBatting;
}

function* playLegacyGame(
  fixture: ExhibitionFixture,
  pitchers: PitchingMatchup,
  tuning: SimulationTuning,
  engine: 1 | 2,
): Generator<GameFrame, void> {
  const advanced = engine === 2 ? tuning.advanced : undefined;
  if (engine === 2 && !advanced)
    throw new Error('Simulation engine 2 requires advancement tuning.');
  const random = seededRandom(fixture.seed);
  const geometryRandom = seededRandom(fixture.seed + contactSeedOffset);
  const fieldingRandom = seededRandom(fixture.seed + 2);
  const plays: PlateAppearanceEvent[] = [];
  const scorecard = createScorecard(fixture);
  let lineScore = scorecard.lineScore();
  let pitches: PitchEvent[] = [];
  let count = emptyCount;
  let state = openingState;

  for (let sequence = 1; sequence <= pitchLimit; sequence++) {
    const { batting, inning, bases, nextBatter } = state;
    const batter = batterAt(fixture[batting], nextBatter[batting]);
    if (!batter) throw new Error('Legacy games cannot use a vacant batting slot.');
    const batterId = batter.id;
    const pitcherSide = batting === 'away' ? 'home' : 'away';
    const effects = matchupEffects(
      batter.battingProfile,
      fixture[pitcherSide].startingPitcher.pitchingProfile,
      tuning.ratings,
    );
    const pitch = selectPitch(pitchers[pitcherSide], count, tuning.pitching, random);
    const outcome = respondToPitch(pitch, count, tuning.batter, random, effects.contactAdjustment);
    const pitchEvent = { ...pitch, outcome, countBefore: count };
    const event: GamePitchEvent = { sequence, batting, inning, batterId, pitch: pitchEvent };
    pitches.push(pitchEvent);
    scorecard.recordPitch(pitcherSide, outcome);

    const next = advanceCount(count, outcome);
    if ('count' in next) {
      count = next.count;
      yield {
        event,
        position: positionAt(state, count, fixture),
        lineScore,
        boxScore: scorecard.boxScore(),
      };
      continue;
    }

    const { outcome: playOutcome, ...tracking } = settlePitch(
      next.result,
      tuning,
      effects,
      random,
      geometryRandom,
    );
    const context = { batterId, bases, outs: state.outs };
    const resolution = advanced
      ? resolveAdvancedPlay(
          playOutcome,
          context,
          chooseAdvancement(playOutcome, context, tracking.contact, advanced, fieldingRandom),
        )
      : resolvePlay(
          playOutcome,
          context,
          chooseGroundBallPlan(playOutcome, bases, tuning.fielding, fieldingRandom),
        );
    const resolved = applyPlay(state, resolution, fixture);
    const play = recordPlateAppearance(event, pitches, resolved.credited, bases, tracking, engine);
    plays.push(play);
    scorecard.record(play);
    lineScore = scorecard.lineScore();

    state = resolved.state;
    count = emptyCount;
    pitches = [];
    const position = positionAt(state, count, fixture);
    const completedEvent = { ...event, play, ...tracking };
    const boxScore = scorecard.boxScore();
    if (state.final) {
      yield {
        event: completedEvent,
        position,
        lineScore,
        boxScore,
        result: { ...boxScore, plays },
      };
      return;
    }
    yield { event: completedEvent, position, lineScore, boxScore };
  }

  throw new Error(`The game did not finish within ${pitchLimit} pitches.`);
}

function validateNonDhGame(fixture: ExhibitionFixture, tuning: SimulationTuning['pitcherBatting']) {
  if (!tuning)
    throw new Error('A game without a designated hitter requires pitcher batting tuning.');
  for (const { lineup, startingPitcher } of [fixture.away, fixture.home]) {
    const pitchers = lineup.filter(({ position }) => position === 'P');
    if (
      lineup.length !== 9 ||
      pitchers.length !== 1 ||
      pitchers[0].id !== startingPitcher.id ||
      lineup.some(({ position }) => position === 'DH') ||
      new Set(lineup.map(({ position }) => position)).size !== 9 ||
      new Set(lineup.map(({ id }) => id)).size !== 9
    ) {
      throw new Error(
        'A game without a designated hitter requires the starting pitcher and eight position players.',
      );
    }
  }
}

function recordPlateAppearance(
  { batting, inning, batterId }: GamePitchEvent,
  pitches: readonly PitchEvent[],
  credited: ReturnType<typeof resolvePlay>,
  bases: GameState['bases'],
  tracking: Pick<GamePitchEvent, 'contact'>,
  engine: 1 | 2,
): PlateAppearanceEvent {
  const { outcome, outsRecorded, scoredPlayerIds, actions, heldRunnerIds } = credited;
  const fielding =
    engine === 2
      ? advancedFielding(tracking.contact, credited, batterId)
      : { defense: defensiveTouches(tracking.contact, credited, batterId) };
  return {
    batting,
    inning,
    batterId,
    pitches,
    outcome,
    outsRecorded,
    scoredPlayerIds,
    ...tracking,
    runners: runnerMoves(bases, batterId, credited),
    ...fielding,
    ...(actions ? { actions } : {}),
    ...(heldRunnerIds ? { heldRunnerIds } : {}),
  };
}

function settlePitch(
  result: 'walk' | 'strikeout' | 'hitByPitch' | 'inPlay',
  tuning: SimulationTuning,
  bias: FairBallBias,
  random: Random,
  geometryRandom: Random,
): { outcome: PlayOutcome; contact?: GamePitchEvent['contact'] } {
  if (result !== 'inPlay') return { outcome: result };
  return resolveContact(
    selectFairBall(tuning.fairBall, random, bias),
    tuning.contact,
    geometryRandom,
  );
}
