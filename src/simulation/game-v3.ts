import { randomFor } from '#helpers/generation/selection';
import type { ExhibitionFixture } from '#models/exhibition';
import type {
  BattingSide,
  Count,
  GameForfeit,
  GamePitchEvent,
  GameResult,
  GameSubstitution,
  PitchEvent,
  PlateAppearanceEvent,
  RunnerPlayEvent,
  SubstitutionEvent,
} from '#models/game-result';
import { decideContact, resolveV3Play } from '#simulation/decisions/pitch-contact/contact-v3';
import {
  emergencyDefense,
  pitcherBattingProfile,
} from '#simulation/decisions/managers/emergency-pitcher';
import { advancedFielding } from '#simulation/decisions/defense/fielding';
import { matchupEffects } from '#simulation/decisions/pitch-contact/matchup';
import { selectPitch, type PitchingMatchup } from '#simulation/decisions/pitch-contact/pitching';
import {
  battingHand,
  executePitch,
  respondV3,
} from '#simulation/decisions/pitch-contact/plate-pitch-v3';
import { boundedRating, shiftRareOdds } from '#simulation/decisions/pitch-contact/ratings';
import { chooseSteal, resolveSteal } from '#simulation/decisions/stealing';
import {
  emptyCount,
  pitchLimit,
  positionAt,
  type GameFrame,
  type GameTermination,
} from '#simulation/models/game-frame';
import type { PitcherBattingTuning, SimulationTuning } from '#simulation/models/tuning';
import type { StaffTuning } from '#simulation/models/manager-policy';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import { advanceCount } from '#simulation/rules/count';
import {
  applyPlay,
  applyRunnerPlay,
  openingState,
  type GameState,
} from '#simulation/rules/game-flow';
import { runnerMoves, type ResolvedPlay } from '#simulation/rules/play-resolution';
import { fieldingBoxScore } from '#simulation/scoring/fielding-scorecard';
import { createScorecard, type ScorerVersion } from '#simulation/scoring/score-game';
import {
  activeFielders,
  createActiveClubs,
  opposite,
} from '#simulation/rules/substitutions/active-clubs';
import { regulationReached } from '#simulation/rules/substitutions/emergency-lineup';
import { createInjuryLog } from '#simulation/decisions/injuries';
import type { InjuryTuning } from '#simulation/models/injury-tuning';

export interface GameOptions {
  readonly injuredPitcher?: (input: {
    side: BattingSide;
    pitcherId: string;
    inning: number;
    sequence: number;
  }) => boolean;
}

export function* playGameV3(
  fixture: ExhibitionFixture,
  repertoires: PitchingMatchup,
  tuning: SimulationTuning,
  scorerVersion: ScorerVersion,
  pitcherBatting?: PitcherBattingTuning,
  staff?: StaffTuning,
  firstBaseCarryDistance?: number,
  features: GameOptions & { emergency?: boolean; fielding?: boolean } = {},
): Generator<GameFrame, GameTermination | void> {
  const { advanced, v3 } = tuning;
  if (!advanced || !v3)
    throw new Error('Simulation engine 3 requires advancement and player tuning.');
  const scoreTuning = { ...tuning, advanced, v3 };
  const scorecard = createScorecard(fixture, scorerVersion);
  const fieldingBox = fieldingBoxScore(features.fielding, {
    away: activeFielders(fixture.away),
    home: activeFielders(fixture.home),
  });
  const emergency = Boolean(features.emergency);
  const clubs = staff && createActiveClubs(fixture, staff, scorecard, emergency);
  const injuries = gameInjuries(fixture.seed, clubs, emergency, tuning.injuries);
  const plays: PlateAppearanceEvent[] = [];
  const runnerPlays: RunnerPlayEvent[] = [];
  const substitutionLog: SubstitutionEvent[] = [];
  let pitches: PitchEvent[] = [];
  let count = emptyCount;
  let state = openingState;

  for (let sequence = 1; sequence <= pitchLimit; sequence++) {
    const side = opposite(state.batting);
    const { setup, lineup } = gameAlignment(
      fixture,
      clubs,
      state,
      side,
      sequence,
      pitches.length === 0,
      features,
      emergency,
    );
    if (setup) state = setup.state;
    if (setup?.forfeit) {
      const position = framePosition(state, count, lineup, Boolean(clubs));
      const box = fieldingBox(scorecard.boxScore());
      const forfeit: GameForfeit = {
        losingSide: setup.forfeit,
        inning: state.inning,
        stage: 'inGame',
        countsStats: regulationReached(
          state,
          fixture.rules.regulationInnings,
          box.home.innings[state.inning - 1] ?? 0,
        ),
      };
      return {
        position,
        forfeit,
        result: {
          ...box,
          forfeit,
          plays,
          runnerPlays,
          substitutions: substitutionLog,
          ...injuries.summary(),
        },
      };
    }
    const pitch = playPitch(
      lineup,
      repertoires[side],
      scoreTuning,
      state,
      count,
      sequence,
      pitcherBatting,
      clubs,
      emergency,
    );
    const eventWithDefense = recordedPitchEvent(pitch, setup, plays.length, substitutionLog);
    const previous = state;
    pitches.push(eventWithDefense.pitch);
    scorecard.recordPitch(side, eventWithDefense.pitch.outcome, eventWithDefense.pitcherId);
    const settled = settlePitch({
      scorecard,
      active: lineup,
      pitch,
      event: eventWithDefense,
      state,
      pitches,
      plays,
      runnerPlays,
      tuning: v3,
      firstBaseCarryDistance,
    });
    state = settled.state;
    count = settled.count;
    const halfEnded = endedHalf(previous, state);
    const event = injuries.record(settled.event, halfEnded, plays.length);
    if (event.play || halfEnded) pitches = [];

    clubs?.settle(side, pitch.normalizedMiss, Boolean(event.play), halfEnded);
    const frame = {
      event,
      position: framePosition(state, count, lineup, Boolean(clubs)),
      lineScore: scorecard.lineScore(),
      boxScore: fieldingBox(scorecard.boxScore(), event),
    };
    if (state.final) {
      yield finalFrame(
        frame,
        plays,
        runnerPlays,
        injuries.summary(),
        clubs ? substitutionLog : undefined,
      );
      return;
    }
    yield frame;
  }
  throw new Error(`The game did not finish within ${pitchLimit} pitches.`);
}

function gameInjuries(
  seed: number,
  clubs: ReturnType<typeof createActiveClubs> | undefined,
  emergency: boolean,
  tuning?: InjuryTuning,
) {
  return createInjuryLog(seed, clubs && emergency ? tuning : undefined, clubs?.injure);
}

function gameAlignment(
  fixture: ExhibitionFixture,
  clubs: ReturnType<typeof createActiveClubs> | undefined,
  state: GameState,
  side: BattingSide,
  sequence: number,
  betweenBatters: boolean,
  options: GameOptions,
  emergency: boolean,
) {
  if (!clubs) return { lineup: fixture };
  const injured =
    emergency &&
    betweenBatters &&
    Boolean(
      options.injuredPitcher?.({
        side,
        pitcherId: clubs.pitcherId(side),
        inning: state.inning,
        sequence,
      }),
    );
  const setup = clubs.prepare(state, betweenBatters, injured);
  return { setup, lineup: clubs.fixture() };
}

function recordedPitchEvent(
  { event, defense }: ReturnType<typeof playPitch>,
  setup: { changes: readonly GameSubstitution[] } | undefined,
  afterPlateAppearances: number,
  log: SubstitutionEvent[],
): GamePitchEvent {
  if (!setup) return event;
  const { changes } = setup;
  const defended: GamePitchEvent = {
    ...event,
    pitcherId: defense.startingPitcher.id,
    fielders: activeFielders(defense),
  };
  if (!changes.length) return defended;
  const { sequence, inning, batting } = event;
  log.push({ sequence, inning, batting, changes, afterPlateAppearances });
  return { ...defended, substitutions: changes };
}

function framePosition(
  state: GameState,
  count: Count,
  fixture: ExhibitionFixture,
  active: boolean,
) {
  const position = positionAt(state, count, fixture);
  return active
    ? { ...position, fielders: activeFielders(fixture[opposite(state.batting)]) }
    : position;
}

function finalFrame(
  frame: GameFrame,
  plays: PlateAppearanceEvent[],
  runnerPlays: RunnerPlayEvent[],
  injuries: Pick<GameResult, 'injuries'>,
  substitutions?: SubstitutionEvent[],
): GameFrame {
  return {
    ...frame,
    result: {
      ...frame.boxScore,
      plays,
      runnerPlays,
      ...(substitutions && { substitutions }),
      ...injuries,
    },
  };
}

interface PitchResolution {
  readonly scorecard: ReturnType<typeof createScorecard>;
  readonly active: ExhibitionFixture;
  readonly pitch: ReturnType<typeof playPitch>;
  readonly event: GamePitchEvent;
  readonly state: GameState;
  readonly pitches: readonly PitchEvent[];
  readonly plays: PlateAppearanceEvent[];
  readonly runnerPlays: RunnerPlayEvent[];
  readonly tuning: V3Tuning;
  readonly firstBaseCarryDistance?: number;
}

function settlePitch({
  scorecard,
  active,
  pitch,
  event,
  state,
  pitches,
  plays,
  runnerPlays,
  tuning,
  firstBaseCarryDistance,
}: PitchResolution) {
  const { next, offense, defense, batter, effects, bunt, draw, contactTuning } = pitch;
  if ('count' in next) {
    const intent =
      !bunt && isTaken(event.pitch)
        ? chooseSteal(state, offense, defense, tuning, draw('steal-intent'))
        : undefined;
    if (!intent) return { state, count: next.count, event };
    const decision = resolveSteal(
      intent,
      event.pitch,
      pitch.hand,
      state,
      plays.length,
      tuning,
      draw('steal-race'),
    );
    const steal = event.pitcherId ? { ...decision, sequence: event.sequence } : decision;
    const moved = applyRunnerPlay(state, steal, active);
    runnerPlays.push(steal);
    scorecard.recordRunnerPlay(steal, event.pitcherId);
    const ended = endedHalf(state, moved.state);
    if (ended)
      scorecard.finishHalf({ batting: state.batting, inning: state.inning, bases: moved.stranded });
    return {
      state: moved.state,
      count: ended ? emptyCount : next.count,
      event: { ...event, runnerPlay: steal },
    };
  }

  const context = { batterId: batter.id, bases: state.bases, outs: state.outs };
  const decision =
    next.result === 'inPlay'
      ? decideContact(
          { offense, defense, batter, context, effects },
          bunt,
          contactTuning,
          draw('contact'),
          draw('fielding'),
        )
      : { outcome: next.result };
  const resolved = applyPlay(state, resolveV3Play(decision, context), active);
  const play = appearance(
    event,
    pitches,
    state,
    resolved.credited,
    decision.contact,
    firstBaseCarryDistance,
  );
  plays.push(play);
  scorecard.record(
    play,
    {
      basesBefore: state.bases,
      outsBefore: state.outs,
      basesAfter: resolved.credited.bases,
      reconstruct: (bases, outs) =>
        resolveV3Play(decision, { batterId: batter.id, bases, outs }, true),
    },
    event.pitcherId,
  );
  if (endedHalf(state, resolved.state))
    scorecard.finishHalf({
      batting: state.batting,
      inning: state.inning,
      bases: resolved.credited.bases,
    });
  return {
    state: resolved.state,
    count: emptyCount,
    event: { ...event, play, ...(decision.contact && { contact: decision.contact }) },
  };
}

function playPitch(
  fixture: ExhibitionFixture,
  repertoire: PitchingMatchup[BattingSide],
  tuning: SimulationTuning & { v3: V3Tuning; advanced: NonNullable<SimulationTuning['advanced']> },
  state: GameState,
  count: Count,
  sequence: number,
  pitcherBatting: PitcherBattingTuning | undefined,
  clubs?: ReturnType<typeof createActiveClubs>,
  emergency = false,
) {
  const { batting, inning } = state;
  const draw = (stage: string) => randomFor(fixture.seed, `${sequence}/${stage}`);
  const fieldingSide: BattingSide = batting === 'away' ? 'home' : 'away';
  const offense = fixture[batting];
  const defense = emergency ? emergencyDefense(fixture[fieldingSide]) : fixture[fieldingSide];
  const batter = offense.lineup[state.nextBatter[batting]];
  const pitcher = defense.startingPitcher;
  const profile = pitcherBattingProfile(pitcherBatting, batter, emergency);
  const hand = battingHand(batter, pitcher.throws);
  const effects = matchupEffects(batter.battingProfile, pitcher.pitchingProfile, tuning.ratings);
  const pitching = profile
    ? {
        ...tuning.pitching,
        zoneRate: Math.min(1, tuning.pitching.zoneRate + profile.zoneRateBoost),
      }
    : tuning.pitching;
  const target = selectPitch(
    clubs?.repertoire(fieldingSide) ?? repertoire,
    count,
    pitching,
    draw('pitch-target'),
  );
  const executed = executePitch(
    target,
    hand,
    pitcher.pitchingProfile,
    tuning.v3,
    draw('pitch-execution'),
    clubs?.scatter(fieldingSide),
  );
  const bunt = willBunt(
    state,
    count,
    batter.battingProfile?.contact,
    tuning.v3,
    draw('bunt-intent')(),
    profile?.buntAttemptScale ?? 1,
  );
  const batterTuning = profile ? { ...tuning.batter, ...profile.batting } : tuning.batter;
  const outcome = respondV3(
    executed,
    count,
    batter,
    effects.contactAdjustment,
    bunt,
    batterTuning,
    tuning.v3,
    draw('batting'),
  );
  const event: GamePitchEvent = {
    sequence,
    batting,
    inning,
    batterId: batter.id,
    pitch: { ...executed, outcome, countBefore: count },
  };
  const contactTuning = profile ? { ...tuning, fairBall: profile.fairBall } : tuning;
  const normalizedMiss =
    tuning.v3.commandMiss > 0
      ? Math.hypot(executed.x - target.x, executed.y - target.y) / tuning.v3.commandMiss
      : 0;
  return {
    event,
    next: advanceCount(count, outcome),
    offense,
    defense,
    batter,
    hand,
    effects,
    bunt,
    draw,
    contactTuning,
    normalizedMiss,
  };
}

function willBunt(
  state: GameState,
  count: Count,
  contact: number | undefined,
  tuning: V3Tuning,
  roll: number,
  attemptScale: number,
) {
  const [first, second, third] = state.bases;
  if (state.outs === 2 || count.strikes === 2 || third || (!first && !second)) return false;
  const other = state.batting === 'away' ? 'home' : 'away';
  const close = Math.abs(state.runs[state.batting] - state.runs[other]) <= 1;
  const situation = state.inning >= 7 && close ? 1.7 : close ? 0.54 : 0.12;
  return (
    roll <
    shiftRareOdds(
      Math.min(1, tuning.buntAttempt * situation * attemptScale),
      boundedRating(contact),
      tuning.maxRareOdds,
    )
  );
}

function isTaken({ outcome }: PitchEvent) {
  return outcome === 'ball' || outcome === 'calledStrike';
}

function endedHalf(before: GameState, after: GameState) {
  return after.final || before.batting !== after.batting;
}

function appearance(
  { batting, inning, batterId }: GamePitchEvent,
  pitches: readonly PitchEvent[],
  state: GameState,
  play: ResolvedPlay,
  contact: GamePitchEvent['contact'],
  firstBaseCarryDistance?: number,
): PlateAppearanceEvent {
  const { outcome, outsRecorded, scoredPlayerIds, actions, heldRunnerIds } = play;
  return {
    batting,
    inning,
    batterId,
    pitches,
    outcome,
    outsRecorded,
    scoredPlayerIds,
    ...(contact && { contact }),
    runners: runnerMoves(state.bases, batterId, play),
    ...advancedFielding(contact, play, batterId, firstBaseCarryDistance),
    ...(actions && { actions }),
    ...(heldRunnerIds && { heldRunnerIds }),
  };
}
