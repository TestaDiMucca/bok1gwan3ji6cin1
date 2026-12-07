import { randomFor } from '#helpers/generation/selection';
import type { ExhibitionFixture } from '#models/exhibition';
import type { BattingSide, Count, GamePitchEvent, PitchEvent, PlateAppearanceEvent, RunnerPlayEvent } from '#models/game-result';
import { decideContact, resolveV3Play } from '#simulation/decisions/contact-v3';
import { advancedFielding } from '#simulation/decisions/fielding';
import { matchupEffects } from '#simulation/decisions/matchup';
import { selectPitch, type PitchingMatchup } from '#simulation/decisions/pitching';
import { battingHand, executePitch, respondV3 } from '#simulation/decisions/plate-pitch-v3';
import { boundedRating, shiftRareOdds } from '#simulation/decisions/ratings';
import { chooseSteal, resolveSteal } from '#simulation/decisions/stealing';
import { emptyCount, pitchLimit, positionAt, type GameFrame } from '#simulation/models/game-frame';
import type { SimulationTuning } from '#simulation/models/tuning';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import { advanceCount } from '#simulation/rules/count';
import { applyPlay, applyRunnerPlay, openingState, type GameState } from '#simulation/rules/game-flow';
import { runnerMoves, type ResolvedPlay } from '#simulation/rules/play-resolution';
import { createScorecard } from '#simulation/scoring/score-game';

export function* playGameV3(
  fixture: ExhibitionFixture, repertoires: PitchingMatchup, tuning: SimulationTuning, scorerVersion: 1 | 2,
): Generator<GameFrame, void> {
  const { advanced, v3 } = tuning;
  if (!advanced || !v3) throw new Error('Simulation engine 3 requires advancement and player tuning.');
  const scoreTuning = { ...tuning, advanced, v3 };
  const scorecard = createScorecard(fixture, scorerVersion);
  const plays: PlateAppearanceEvent[] = [];
  const runnerPlays: RunnerPlayEvent[] = [];
  let pitches: PitchEvent[] = [];
  let count = emptyCount;
  let state = openingState;

  for (let sequence = 1; sequence <= pitchLimit; sequence++) {
    const pitch = playPitch(fixture, repertoires, scoreTuning, state, count, sequence);
    let { event } = pitch;
    const { next, fieldingSide, offense, defense, batter, effects, bunt, draw } = pitch;
    const previous = state;
    pitches.push(event.pitch);
    scorecard.recordPitch(fieldingSide, event.pitch.outcome);

    if ('count' in next) {
      count = next.count;
      const intent = !bunt && isTaken(event.pitch) ? chooseSteal(state, offense, defense, v3, draw('steal-intent')) : undefined;
      if (intent) {
        const steal = resolveSteal(intent, event.pitch, pitch.hand, state, plays.length, v3, draw('steal-race'));
        const moved = applyRunnerPlay(state, steal, fixture);
        state = moved.state;
        event = { ...event, runnerPlay: steal };
        runnerPlays.push(steal);
        scorecard.recordRunnerPlay(steal);
        if (endedHalf(previous, state)) scorecard.finishHalf({ batting: previous.batting, inning: previous.inning, bases: moved.stranded });
      }
      if (endedHalf(previous, state)) {
        count = emptyCount;
        pitches = [];
      }
    } else {
      const context = { batterId: batter.id, bases: state.bases, outs: state.outs };
      const decision = next.result === 'inPlay'
        ? decideContact({ offense, defense, batter, context, effects }, bunt, scoreTuning, draw('contact'), draw('fielding'))
        : { outcome: next.result };
      const resolved = applyPlay(state, resolveV3Play(decision, context), fixture);
      state = resolved.state;
      const play = appearance(event, pitches, previous, resolved.credited, decision.contact);
      plays.push(play);
      scorecard.record(play, {
        basesBefore: previous.bases, outsBefore: previous.outs, basesAfter: resolved.credited.bases,
        reconstruct: (bases, outs) => resolveV3Play(decision, { batterId: batter.id, bases, outs }, true),
      });
      if (endedHalf(previous, state)) scorecard.finishHalf({ batting: previous.batting, inning: previous.inning, bases: resolved.credited.bases });
      event = { ...event, play, ...(decision.contact && { contact: decision.contact }) };
      count = emptyCount;
      pitches = [];
    }

    const boxScore = scorecard.boxScore();
    const frame = { event, position: positionAt(state, count, fixture), lineScore: scorecard.lineScore(), boxScore };
    yield state.final ? { ...frame, result: { ...boxScore, plays, runnerPlays } } : frame;
    if (state.final) return;
  }
  throw new Error(`The game did not finish within ${pitchLimit} pitches.`);
}

function playPitch(
  fixture: ExhibitionFixture, repertoires: PitchingMatchup, tuning: SimulationTuning & { v3: V3Tuning },
  state: GameState, count: Count, sequence: number,
) {
  const { batting, inning } = state;
  const draw = (stage: string) => randomFor(fixture.seed, `${sequence}/${stage}`);
  const fieldingSide: BattingSide = batting === 'away' ? 'home' : 'away';
  const offense = fixture[batting];
  const defense = fixture[fieldingSide];
  const batter = offense.lineup[state.nextBatter[batting]];
  const pitcher = defense.startingPitcher;
  const hand = battingHand(batter, pitcher.throws);
  const effects = matchupEffects(batter.battingProfile, pitcher.pitchingProfile, tuning.ratings);
  const target = selectPitch(repertoires[fieldingSide], count, tuning.pitching, draw('pitch-target'));
  const executed = executePitch(target, hand, pitcher.pitchingProfile, tuning.v3, draw('pitch-execution'));
  const bunt = willBunt(state, count, batter.battingProfile?.contact, tuning.v3, draw('bunt-intent')());
  const outcome = respondV3(executed, count, batter, effects.contactAdjustment, bunt, tuning.batter, tuning.v3, draw('batting'));
  const event: GamePitchEvent = { sequence, batting, inning, batterId: batter.id, pitch: { ...executed, outcome, countBefore: count } };
  return { event, next: advanceCount(count, outcome), fieldingSide, offense, defense, batter, hand, effects, bunt, draw };
}

function willBunt(state: GameState, count: Count, contact: number | undefined, tuning: V3Tuning, roll: number) {
  const [first, second, third] = state.bases;
  if (state.outs === 2 || count.strikes === 2 || third || (!first && !second)) return false;
  const other = state.batting === 'away' ? 'home' : 'away';
  const close = Math.abs(state.runs[state.batting] - state.runs[other]) <= 1;
  const situation = state.inning >= 7 && close ? 1.7 : close ? 0.54 : 0.12;
  return roll < shiftRareOdds(tuning.buntAttempt * situation, boundedRating(contact), tuning.maxRareOdds);
}

function isTaken({ outcome }: PitchEvent) {
  return outcome === 'ball' || outcome === 'calledStrike';
}

function endedHalf(before: GameState, after: GameState) {
  return after.final || before.batting !== after.batting;
}

function appearance(
  { batting, inning, batterId }: GamePitchEvent, pitches: readonly PitchEvent[], state: GameState,
  play: ResolvedPlay, contact: GamePitchEvent['contact'],
): PlateAppearanceEvent {
  const { outcome, outsRecorded, scoredPlayerIds, actions, heldRunnerIds } = play;
  return {
    batting, inning, batterId, pitches, outcome, outsRecorded, scoredPlayerIds,
    ...(contact && { contact }), runners: runnerMoves(state.bases, batterId, play), ...advancedFielding(contact, play, batterId),
    ...(actions && { actions }), ...(heldRunnerIds && { heldRunnerIds }),
  };
}
