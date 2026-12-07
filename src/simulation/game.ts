import { seededRandom, type Random } from '#helpers/random';
import type { ExhibitionFixture } from '#models/exhibition';
import type { GamePitchEvent, GamePosition, GameResult, PitchEvent, PlateAppearanceEvent, PlayOutcome } from '#models/game-result';
import { chooseAdvancement } from '#simulation/decisions/advancement';
import { respondToPitch } from '#simulation/decisions/batting';
import { resolveContact } from '#simulation/decisions/contact-geometry';
import { selectFairBall, type FairBallBias } from '#simulation/decisions/fair-ball';
import { advancedFielding, chooseGroundBallPlan, defensiveTouches } from '#simulation/decisions/fielding';
import { matchupEffects } from '#simulation/decisions/matchup';
import { selectPitch, type PitchingMatchup } from '#simulation/decisions/pitching';
import type { SimulationTuning } from '#simulation/models/tuning';
import { resolveAdvancedPlay } from '#simulation/rules/advanced-plays';
import { advanceCount } from '#simulation/rules/count';
import { applyPlay, openingState, type GameState } from '#simulation/rules/game-flow';
import { resolvePlay, runnerMoves } from '#simulation/rules/play-resolution';
import { createScorecard } from '#simulation/scoring/score-game';
import { emptyCount, pitchLimit, positionAt, type GameFrame } from '#simulation/models/game-frame';
import { playGameV3 } from './game-v3.ts';

const contactSeedOffset = 1;

export type SimulationEngine = 1 | 2 | 3;

export function isSimulationEngine(value: unknown): value is SimulationEngine {
  return value === 1 || value === 2 || value === 3;
}

export function openingPosition(fixture: ExhibitionFixture): GamePosition {
  return positionAt(openingState, emptyCount, fixture);
}

export function simulateGame(fixture: ExhibitionFixture, pitchers: PitchingMatchup, tuning: SimulationTuning, engine: SimulationEngine = 1): GameResult {
  for (const frame of playGame(fixture, pitchers, tuning, engine)) {
    if (frame.result) return frame.result;
  }
  throw new Error('The game ended without a final score.');
}

export function* playGame(
  fixture: ExhibitionFixture, pitchers: PitchingMatchup, tuning: SimulationTuning, engine: SimulationEngine = 1,
  scorerVersion: 1 | 2 = engine === 3 ? 2 : 1,
): Generator<GameFrame, void> {
  if (engine === 3) {
    yield* playGameV3(fixture, pitchers, tuning, scorerVersion);
    return;
  }
  const advanced = engine === 2 ? tuning.advanced : undefined;
  if (engine === 2 && !advanced) throw new Error('Simulation engine 2 requires advancement tuning.');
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
    const batter = fixture[batting].lineup[nextBatter[batting]];
    const batterId = batter.id;
    const pitcherSide = batting === 'away' ? 'home' : 'away';
    const effects = matchupEffects(batter.battingProfile, fixture[pitcherSide].startingPitcher.pitchingProfile, tuning.ratings);
    const pitch = selectPitch(pitchers[pitcherSide], count, tuning.pitching, random);
    const outcome = respondToPitch(pitch, count, tuning.batter, random, effects.contactAdjustment);
    const pitchEvent = { ...pitch, outcome, countBefore: count };
    const event: GamePitchEvent = { sequence, batting, inning, batterId, pitch: pitchEvent };
    pitches.push(pitchEvent);
    scorecard.recordPitch(pitcherSide, outcome);

    const next = advanceCount(count, outcome);
    if ('count' in next) {
      count = next.count;
      yield { event, position: positionAt(state, count, fixture), lineScore, boxScore: scorecard.boxScore() };
      continue;
    }

    const { outcome: playOutcome, ...tracking } = settlePitch(next.result, tuning, effects, random, geometryRandom);
    const context = { batterId, bases, outs: state.outs };
    const resolution = advanced
      ? resolveAdvancedPlay(playOutcome, context, chooseAdvancement(playOutcome, context, tracking.contact, advanced, fieldingRandom))
      : resolvePlay(playOutcome, context, chooseGroundBallPlan(playOutcome, bases, tuning.fielding, fieldingRandom));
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
      yield { event: completedEvent, position, lineScore, boxScore, result: { ...boxScore, plays } };
      return;
    }
    yield { event: completedEvent, position, lineScore, boxScore };
  }

  throw new Error(`The game did not finish within ${pitchLimit} pitches.`);
}

function recordPlateAppearance(
  { batting, inning, batterId }: GamePitchEvent, pitches: readonly PitchEvent[], credited: ReturnType<typeof resolvePlay>,
  bases: GameState['bases'], tracking: Pick<GamePitchEvent, 'contact'>, engine: SimulationEngine,
): PlateAppearanceEvent {
  const { outcome, outsRecorded, scoredPlayerIds, actions, heldRunnerIds } = credited;
  const fielding = engine === 2
    ? advancedFielding(tracking.contact, credited, batterId)
    : { defense: defensiveTouches(tracking.contact, credited, batterId) };
  return {
    batting, inning, batterId, pitches, outcome, outsRecorded, scoredPlayerIds, ...tracking,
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
  return resolveContact(selectFairBall(tuning.fairBall, random, bias), tuning.contact, geometryRandom);
}
