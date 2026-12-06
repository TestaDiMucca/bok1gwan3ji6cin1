import { seededRandom, type Random } from '#helpers/random';
import type { ExhibitionFixture } from '#models/exhibition';
import type { Count, GameBoxScore, GameLineScore, GamePitchEvent, GamePosition, GameResult, PitchEvent, PlateAppearanceEvent, PlayOutcome } from '#models/game-result';
import { respondToPitch } from '#simulation/decisions/batting';
import { resolveContact } from '#simulation/decisions/contact-geometry';
import { selectFairBall, type FairBallBias } from '#simulation/decisions/fair-ball';
import { chooseGroundBallPlan, defensiveTouches } from '#simulation/decisions/fielding';
import { matchupEffects } from '#simulation/decisions/matchup';
import { selectPitch, type PitchingMatchup } from '#simulation/decisions/pitching';
import type { SimulationTuning } from '#simulation/models/tuning';
import { advanceCount } from '#simulation/rules/count';
import { applyPlay, openingState, type GameState } from '#simulation/rules/game-flow';
import { resolvePlay, runnerMoves } from '#simulation/rules/play-resolution';
import { createScorecard } from '#simulation/scoring/score-game';

const emptyCount: Count = { balls: 0, strikes: 0 };
const pitchLimit = 10_000;
const contactSeedOffset = 1;

interface GameFrame {
  readonly event: GamePitchEvent;
  readonly position: GamePosition;
  readonly lineScore: GameLineScore;
  readonly boxScore: GameBoxScore;
  readonly result?: GameResult;
}

export function openingPosition(fixture: ExhibitionFixture): GamePosition {
  return positionAt(openingState, emptyCount, fixture);
}

export function simulateGame(fixture: ExhibitionFixture, pitchers: PitchingMatchup, tuning: SimulationTuning): GameResult {
  for (const frame of playGame(fixture, pitchers, tuning)) {
    if (frame.result) return frame.result;
  }
  throw new Error('The game ended without a final score.');
}

export function* playGame(fixture: ExhibitionFixture, pitchers: PitchingMatchup, tuning: SimulationTuning): Generator<GameFrame, void> {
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
    scorecard.recordPitch(pitcherSide);

    const next = advanceCount(count, outcome);
    if ('count' in next) {
      count = next.count;
      yield { event, position: positionAt(state, count, fixture), lineScore, boxScore: scorecard.boxScore() };
      continue;
    }

    const { outcome: playOutcome, ...tracking } = settlePitch(next.result, tuning, effects, random, geometryRandom);
    const fieldingPlan = chooseGroundBallPlan(playOutcome, bases, tuning.fielding, fieldingRandom);
    const resolved = applyPlay(state, resolvePlay(playOutcome, { batterId, bases }, fieldingPlan), fixture);
    const { outcome: credited, outsRecorded, scoredPlayerIds } = resolved.credited;
    const play = {
      batting, inning, batterId, pitches, outcome: credited, outsRecorded, scoredPlayerIds, ...tracking,
      runners: runnerMoves(bases, batterId, resolved.credited),
      defense: defensiveTouches(tracking.contact, resolved.credited, batterId),
    };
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

function positionAt(state: GameState, count: Count, fixture: ExhibitionFixture): GamePosition {
  const { inning, batting, outs, bases, runs, nextBatter } = state;
  return { inning, batting, outs, bases, runs, count, batterId: fixture[batting].lineup[nextBatter[batting]].id };
}

function settlePitch(
  result: 'walk' | 'strikeout' | 'inPlay',
  tuning: SimulationTuning,
  bias: FairBallBias,
  random: Random,
  geometryRandom: Random,
): { outcome: PlayOutcome; contact?: GamePitchEvent['contact'] } {
  if (result !== 'inPlay') return { outcome: result };
  return resolveContact(selectFairBall(tuning.fairBall, random, bias), tuning.contact, geometryRandom);
}
