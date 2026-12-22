import { pitchQualityAdjustment } from '#simulation/decisions/pitch-contact/pitch-response';
import { pitchAround } from '#simulation/decisions/managers/pitch-around';
import {
  advisedSwing,
  homeCall,
  pitchCall,
  receivingAdvice,
} from '#simulation/decisions/umpires/calls';
import { createUmpireAudit } from '#simulation/decisions/umpires/audit';
import { arguesCall, argumentEjection } from '#simulation/decisions/umpires/arguments';
import { managerQuirkStrength } from '#simulation/decisions/managers/personalities/policy';
import { loosePitchFailure } from '#simulation/decisions/runners/incidents/loose-pitch';
import {
  knuckleballContact,
  shapeKnuckleball,
} from '#simulation/decisions/pitch-contact/knuckleball';
import { recordBallMotion } from '#simulation/decisions/defense/ball-motion';
import { recordAssignments } from '#simulation/decisions/defense/fielding';
import { coordinateCatch } from '#simulation/decisions/live-ball/coordinated-catch';
import { appealMissedBase } from '#simulation/decisions/live-ball/missed-base';
import {
  uncaughtThirdRace,
  uncaughtThirdRecovery,
} from '#simulation/decisions/runners/incidents/uncaught-third-race';
import {
  resolveLooseRaces,
  loosePitchCharge,
} from '#simulation/decisions/runners/incidents/loose-races';
import { scoreSimultaneousSteals } from '#simulation/scoring/pitching/incidents/simultaneous-steals';
import { doubleStealFollower } from '#simulation/decisions/runners/incidents/double-steal';
import {
  resolveUncaughtThirdStrike,
  uncaughtThirdStrikeEligibility,
} from '#simulation/rules/incidents/incident-rules';
import { resolvePlay } from '#simulation/rules/play-resolution';
import { resolveCatcherInterference } from '#simulation/rules/catcher-interference';
import { runnerInterference } from '#simulation/rules/runner-interference';
import { resolveObstruction } from '#simulation/rules/obstruction';
import { insideParkBlock } from '#simulation/rules/home-plate-block';
import { decidePrePitchIncident } from '#simulation/decisions/runners/incidents/pre-pitch-incident';
import { applyPrePitchIncident } from '#simulation/rules/game-flow';
import {
  chooseHomeSteal,
  homeStealIncident,
} from '#simulation/decisions/runners/incidents/home-steal';
import { activateSuperUtility } from '#simulation/rules/substitutions/position-eligibility';
import { applyPitchMatchup } from '#simulation/decisions/pitch-contact/matchups/pitch-matchup';
import {
  gameModifierEffects,
  modifierContact,
  modifierPitcher,
  modifierPitching,
} from '#simulation/differentiation/game-modifiers';
import { homeParkModifierEffects } from '#simulation/differentiation/park-effects';
import { quirkStrength } from '#simulation/differentiation/quirks';
import { hotheadEjection } from '#simulation/differentiation/hothead';
import { groundRunner } from '#simulation/differentiation/doldrums';
import { volatileEjection } from '#simulation/differentiation/volatile';
import {
  managerHotheadEjection,
  mediatorPreventsPlayerEjection,
} from '#simulation/differentiation/manager-ejections';
import { pitchContext } from '#simulation/differentiation/pitch-context';
import { disciplinePitch } from '#simulation/discipline/pitch';
import {
  managerBuntAttemptMultiplier,
  managerStealAttemptMultiplier,
} from '#simulation/decisions/managers/personalities/policy';
import {
  chooseBuntPlan,
  finishBuntShow,
  type BuntAction,
} from '#simulation/decisions/pitch-contact/batting/bunt-plan';
import { takenPitchOutcome } from '#simulation/decisions/pitch-contact/plate-pitch-v3';
import { createShakenTracker, shakenTuning } from '#simulation/differentiation/composure';
import { randomFor } from '#helpers/generation/selection';
import { continuousBattingOrder } from '#helpers/game-players';
import type { ExhibitionFixture, ExhibitionTeam } from '#models/exhibition';
import type {
  AutomaticOutEvent,
  BattingSide,
  Count,
  GameAutomaticOutEvent,
  GameForfeit,
  GameEjectionEvent,
  GameManagerEjectionEvent,
  GamePitchEvent,
  GamePrePitchEvent,
  IncidentDetail,
  GameResult,
  GameSubstitution,
  Pitch,
  PitchEvent,
  PlateAppearanceEvent,
  RunnerPlayEvent,
  RunnerRemoval,
  SubstitutionEvent,
} from '#models/game-result';
import {
  annotateParkGroundMuff,
  applyParkGroundError,
  decideContact,
  resolveV3Play,
} from '#simulation/decisions/pitch-contact/contact-v3';
import { caughtFoulInPark } from '#simulation/decisions/air-balls/foul-territory';
import { caughtFoul } from '#simulation/decisions/air-balls/caught-foul';
import { attemptTriplePlay } from '#simulation/decisions/triple-play';
import {
  emergencyDefense,
  pitcherBattingProfile,
} from '#simulation/decisions/managers/emergency-pitcher';
import {
  resolveForceRace,
  resolveHomeForceRace,
  resolveSqueezeRace,
} from '#simulation/decisions/defense/force-race';
import { advancedFielding } from '#simulation/decisions/defense/fielding';
import { defensivePlan } from '#simulation/decisions/defense/alignment';
import {
  interpretOpposition,
  observeOpposition,
  syncOppositionPitching,
  oppositionPitching,
  oppositionCoach,
  battingMatchup,
  runnerTendency,
  type ObservedOpposition,
} from '#simulation/decisions/opposition';
import { matchupEffects } from '#simulation/decisions/pitch-contact/matchup';
import {
  emergencyLob,
  reducedPitchVelocity,
  selectPitch,
  type PitchingMatchup,
} from '#simulation/decisions/pitch-contact/pitching';
import { pitchTypes } from '#models/pitch-types';
import {
  selectPlannedPitch,
  type PitchIntent,
} from '#simulation/decisions/pitch-contact/pitch-plan';
import { plannedResponse } from '#simulation/decisions/pitch-contact/pitch-response';
import {
  battingHand,
  executePitch,
  respondV3,
} from '#simulation/decisions/pitch-contact/plate-pitch-v3';
import { boundedRating, shiftRareOdds } from '#simulation/decisions/pitch-contact/ratings';
import {
  adjudicateSteal,
  chooseSteal,
  plannedSteal,
  resolveSteal,
} from '#simulation/decisions/stealing';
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
import { foulOutcome } from '#simulation/rules/foul-outcomes';
import { intentionalWalkDecision } from '#simulation/decisions/managers/intentional-walk/intentional-walk';
import {
  applyAutomaticOut,
  applyPlay,
  applyRunnerPlay,
  openingState,
  type GameState,
} from '#simulation/rules/game-flow';
import { batterAt, fielderAt } from '#simulation/rules/assignments';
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
import { assertLineupRuleCompatibility } from '#models/league/playing-rules';

export interface GameOptions {
  readonly onTacticUse?: (uses: readonly import('#models/discipline').TacticUse[]) => void;
  readonly onPitchDecision?: (observation: PitchDecisionObservation) => void;
  readonly injuredPitcher?: (input: {
    side: BattingSide;
    pitcherId: string;
    inning: number;
    sequence: number;
  }) => boolean;
}

export interface PitchDecisionObservation {
  readonly target: Pitch;
  readonly intent: PitchIntent;
  readonly pitch: PitchEvent;
  readonly batter: import('#models/exhibition').LineupPlayer;
  readonly previous?: PitchEvent;
  readonly pitcherRole?: 'starter' | 'relief';
  readonly pitcherHand?: import('#models/exhibition').ThrowingHand;
  readonly battingHand?: import('#models/exhibition').ThrowingHand;
  readonly policy?: V3Tuning['pitchSelection'];
}

interface PreviousPitch {
  readonly batterId: string;
  readonly pitch: PitchEvent;
}

function observePitch(
  options: GameOptions,
  pitch: Pick<
    ReturnType<typeof playPitch>,
    'target' | 'intent' | 'batter' | 'pitcherRole' | 'pitcherHand' | 'hand'
  >,
  recorded: PitchEvent,
  previous?: PreviousPitch,
  policy?: V3Tuning['pitchSelection'],
): PreviousPitch | undefined {
  options.onPitchDecision?.({
    target: pitch.target,
    intent: pitch.intent,
    pitch: recorded,
    batter: pitch.batter,
    pitcherRole: pitch.pitcherRole,
    pitcherHand: pitch.pitcherHand,
    battingHand: pitch.hand,
    previous: previous?.batterId === pitch.batter.id ? previous.pitch : undefined,
    policy,
  });
  return recorded.intentional ? undefined : { batterId: pitch.batter.id, pitch: recorded };
}

function utilityEnabled(fixture: ExhibitionFixture, tuning: V3Tuning): boolean {
  return Boolean(
    tuning.extendedQuirks?.superUtilityFieldingPenalty && fixture.differentiation?.quirks,
  );
}

function activateUtilityFixture(fixture: ExhibitionFixture, enabled: boolean): ExhibitionFixture {
  const club = (team: ExhibitionFixture['away']) => ({
    ...team,
    lineup: team.lineup.map((player) => activateSuperUtility(player, enabled)),
    ...(team.available && {
      available: {
        ...team.available,
        bench: team.available.bench.map((player) => activateSuperUtility(player, enabled)),
      },
    }),
  });
  return { ...fixture, away: club(fixture.away), home: club(fixture.home) };
}

function startingDesignatedHitters(team: ExhibitionFixture['home']) {
  const continuous = continuousBattingOrder(team);
  if (continuous)
    return continuous.filter(({ position }) => position === 'DH').map(({ player }) => player.id);
  return team.lineup.filter(({ position }) => position === 'DH').map(({ id }) => id);
}

export function* playGameV3(
  fixture: ExhibitionFixture,
  repertoires: PitchingMatchup,
  tuning: SimulationTuning,
  scorerVersion: ScorerVersion,
  pitcherBatting?: PitcherBattingTuning,
  staff?: StaffTuning,
  firstBaseCarryDistance?: number,
  features: GameOptions & {
    emergency?: boolean;
    fielding?: boolean;
    incidents?: boolean;
    intentionalWalk?: boolean;
  } = {},
): Generator<GameFrame, GameTermination | void> {
  assertLineupRuleCompatibility(fixture.rules);
  const { advanced, v3 } = requiredV3Tuning(tuning);
  fixture = activateUtilityFixture(fixture, utilityEnabled(fixture, v3));
  const scoreTuning = { ...tuning, advanced, v3 };
  const scorecard = createScorecard(fixture, scorerVersion);
  const fieldingBox = fieldingBoxScore(
    features.fielding,
    {
      away: activeFielders(fixture.away),
      home: activeFielders(fixture.home),
    },
    {
      away: startingDesignatedHitters(fixture.away),
      home: startingDesignatedHitters(fixture.home),
    },
    Boolean(v3.fieldingEvidence),
  );
  const emergency = Boolean(features.emergency);
  const clubs = staff && createActiveClubs(fixture, staff, scorecard, emergency);
  requireEjectionSubstitutions(fixture, v3, clubs);
  const injuries = gameInjuries(fixture, clubs, emergency, tuning.injuries);
  const plays: PlateAppearanceEvent[] = [];
  const completedByPitcher = new Map<string, number>();
  const automaticOuts: AutomaticOutEvent[] = [];
  const runnerPlays: RunnerPlayEvent[] = [];
  const incidents: IncidentDetail[] = [];
  let disengagement = { count: 0 };
  let preparedAppearance = false;
  const substitutionLog: SubstitutionEvent[] = [];
  const ejections: GameEjectionEvent[] = [];
  const managerEjections: GameManagerEjectionEvent[] = [];
  const audit = createUmpireAudit(fixture, tuning.umpire);
  let pitches: PitchEvent[] = [];
  let previousPitch: PreviousPitch | undefined;
  let count = emptyCount;
  let state = openingState;
  let intentionalWalk: boolean | undefined;
  const composure = shakenTuning(fixture, v3.composure);
  const shaken = createShakenTracker(fixture.seed, composure);
  const opposition: Record<BattingSide, ObservedOpposition> = { away: {}, home: {} };
  const evidence = v3.defensiveAlignment ? opposition : undefined;

  for (let sequence = 1; sequence <= pitchLimit; sequence++) {
    const side = opposite(state.batting);
    const { setup, lineup } = gameAlignment(
      fixture,
      clubs,
      state,
      side,
      sequence,
      shouldPrepareAppearance(pitches, features, preparedAppearance),
      features,
      emergency,
      count,
    );
    if (setup) state = setup.state;
    const losingSide = setupForfeit(setup);
    if (losingSide) {
      recordForfeitChanges(setup, state, sequence, plays.length, substitutionLog);
      const termination = createInGameForfeit({
        state,
        count,
        lineup,
        clubs,
        fieldingBox,
        scorecard,
        fixture,
        plays,
        automaticOuts,
        runnerPlays,
        substitutionLog,
        injuries,
        ejections,
        managerEjections,
        losingSide,
      });
      return { ...termination, result: audit.result(termination.result) };
    }
    if (!batterAt(lineup[state.batting], state.nextBatter[state.batting])) {
      const automatic = automaticOutFrame({
        opposition: evidence,
        sequence,
        state,
        lineup,
        setup,
        appearances: plays.length,
        automaticOuts,
        substitutionLog,
        scorecard,
        fieldingBox,
        clubs,
        plays,
        runnerPlays,
        injuries,
        features,
        incidents,
        ejections,
        managerEjections,
      });
      state = automatic.state;
      count = emptyCount;
      pitches = [];
      preparedAppearance = false;
      intentionalWalk = undefined;
      disengagement = { count: 0 };
      yield audit.frame(automatic.frame);
      if (automatic.finished) return;
      continue;
    }
    intentionalWalk = resolveIntentionalWalk(
      intentionalWalk,
      state,
      lineup,
      v3,
      features.intentionalWalk,
      fixture.seed,
      sequence,
    );
    const incidentTuning = enabledIncidentTuning(features, v3);
    const preview = previewDelayedBalk({
      appearances: plays.length,
      incidentTuning,
      fixture,
      lineup,
      state,
      side,
      sequence,
      count,
      repertoires,
      scoreTuning,
      pitcherBatting,
      clubs,
      emergency,
      intentional: intentionalWalk,
      shaken: shaken.magnitude(lineup[side].startingPitcher.id),
      previousPitch,
      opposition: opposition[state.batting],
      umpire: audit.current(),
      completedByPitcher,
    });
    const directIncident = unwaivedIncidentTuning(incidentTuning, preview);
    const direct = directIncidentFrame({
      opposition: evidence,
      directIncident,
      state,
      count,
      lineup,
      side,
      disengagement,
      preparedAppearance,
      intentionalWalk,
      pitches,
      seed: fixture.seed,
      sequence,
      setup,
      scorecard,
      fieldingBox,
      incidents,
      substitutionLog,
      appearances: plays.length,
      automaticOuts,
      shaken,
      clubs,
      plays,
      runnerPlays,
      injuries,
      ejections,
      managerEjections,
    });
    disengagement = direct.disengagement;
    preparedAppearance = direct.preparedAppearance;
    if (direct.frame) {
      state = direct.state;
      count = direct.count;
      intentionalWalk = direct.intentionalWalk;
      pitches = direct.pitches;
      if (!pitches.length) previousPitch = undefined;
      yield audit.frame(direct.frame);
      if (direct.finished) return;
      continue;
    }
    if (preview) preparedAppearance = true;
    const chosen = choosePitch(preview, () =>
      playPitch(
        lineup,
        repertoires[side],
        scoreTuning,
        state,
        count,
        sequence,
        pitcherBatting,
        clubs,
        emergency,
        fixture,
        shaken.magnitude(lineup[side].startingPitcher.id),
        previousPitch,
        plays.length,
        opposition[state.batting],
        audit.current(),
        completedByPitcher,
      ),
    );
    const pitch = prepareIntentionalPitch(chosen, count, intentionalWalk);
    recordTacticUses(features, pitch.uses, intentionalWalk);
    const recorded = recordedPitchEvent(pitch, setup, plays.length, substitutionLog);
    previousPitch = observePitch(features, pitch, recorded.pitch, previousPitch, v3.pitchSelection);
    const eventWithDefense = withStrikeoutCredit(recorded, state, clubs);
    audit.record(eventWithDefense.pitch.umpireCall);
    const previous = state;
    pitches.push(eventWithDefense.pitch);
    scorecard.recordPitch(side, eventWithDefense.pitch.outcome, eventWithDefense.pitcherId);
    const resolution: PitchResolution = {
      scorecard,
      active: lineup,
      pitch,
      event: eventWithDefense,
      state,
      pitches,
      plays,
      runnerPlays,
      incidents,
      incidentEnabled: pitchIncidentsEnabled(features.incidents, intentionalWalk),
      tuning: v3,
      firstBaseCarryDistance,
    };
    let settled = settlePitch(resolution);
    settled = settleWalkLoosePitch(settled, resolution);
    settled = settleIntentionalWalkSteal(
      settled,
      previous,
      lineup,
      pitch,
      plays.length,
      scorecard,
      runnerPlays,
      intentionalWalk,
    );
    shaken.after(
      previous,
      settled.state,
      side,
      lineup[side].startingPitcher,
      scorecard.boxScore,
      sequence,
    );
    state = settled.state;
    count = settled.count;
    const halfEnded = endedHalf(previous, state);
    const injuredEvent = injuries.record(settled.event, halfEnded, plays.length);
    const event = recordEjection(
      injuredEvent,
      pitch,
      fixture,
      v3,
      clubs,
      plays.length,
      ejections,
      managerEjections,
      audit.argumentsLog,
      tuning.umpire,
    );
    if (event.play && eventWithDefense.pitcherId) {
      const id = eventWithDefense.pitcherId;
      completedByPitcher.set(id, (completedByPitcher.get(id) ?? 0) + 1);
    }
    auditPlayCalls(audit, event);
    observeGameOpposition(evidence, event, previous.bases);
    if (appearanceFinished(event, halfEnded)) {
      pitches = [];
      previousPitch = undefined;
      preparedAppearance = false;
      intentionalWalk = undefined;
      disengagement = { count: 0 };
    } else if (incidentAdvanced(event)) disengagement = { count: 0 };

    settleGameClubs(
      clubs,
      side,
      pitch.normalizedMiss,
      event,
      halfEnded,
      Boolean(fixture.differentiation?.quirks),
    );
    const frame = {
      event,
      position: framePosition(state, count, lineup, Boolean(clubs)),
      lineScore: scorecard.lineScore(),
      boxScore: fieldingBox(scorecard.boxScore(), event),
    };
    syncOppositionPitching(evidence, event.batting, frame.boxScore);
    if (state.final) {
      yield audit.frame(
        finalFrame(
          frame,
          plays,
          runnerPlays,
          injuries.summary(),
          optionalSubstitutions(clubs, substitutionLog),
          optionalIncidents(features, incidents),
          ejections,
          managerEjections,
          automaticOuts,
          evidence,
        ),
      );
      return;
    }
    yield frame;
  }
  throw new Error(`The game did not finish within ${pitchLimit} pitches.`);
}

function auditPlayCalls(audit: ReturnType<typeof createUmpireAudit>, event: GamePitchEvent) {
  audit.record(event.play?.umpireCall);
  event.play?.umpireCalls?.forEach(audit.record);
  audit.record(event.incident?.umpireCall);
  audit.record(event.runnerPlay?.umpireCall);
  event.runnerPlays?.forEach((play) => audit.record(play.umpireCall));
}

function observeGameOpposition(
  evidence: Record<BattingSide, ObservedOpposition> | undefined,
  event: GamePitchEvent,
  bases: GameState['bases'],
) {
  if (evidence) observeOpposition(evidence[event.batting], event, bases);
}

function settleGameClubs(
  clubs: ReturnType<typeof createActiveClubs> | undefined,
  side: BattingSide,
  normalizedMiss: number,
  event: GamePitchEvent,
  halfEnded: boolean,
  quirksEnabled: boolean,
) {
  clubs?.settle(
    side,
    normalizedMiss,
    Boolean(event.play),
    halfEnded,
    event.play?.outcome,
    Boolean(event.play?.runners.some((runner) => runner.from === 0 && runner.result === 'safe')),
    event.pitch.kind,
    quirksEnabled,
  );
}

function automaticOutFrame({
  opposition,
  sequence,
  state: before,
  lineup,
  setup,
  appearances,
  automaticOuts,
  substitutionLog,
  scorecard,
  fieldingBox,
  clubs,
  plays,
  runnerPlays,
  injuries,
  features,
  incidents,
  ejections,
  managerEjections,
}: {
  opposition?: Record<BattingSide, ObservedOpposition>;
  sequence: number;
  state: GameState;
  lineup: ExhibitionFixture;
  setup: ReturnType<typeof gameAlignment>['setup'];
  appearances: number;
  automaticOuts: AutomaticOutEvent[];
  substitutionLog: SubstitutionEvent[];
  scorecard: ReturnType<typeof createScorecard>;
  fieldingBox: ReturnType<typeof fieldingBoxScore>;
  clubs: ReturnType<typeof createActiveClubs> | undefined;
  plays: PlateAppearanceEvent[];
  runnerPlays: RunnerPlayEvent[];
  injuries: ReturnType<typeof gameInjuries>;
  features: GameOptions & {
    emergency?: boolean;
    fielding?: boolean;
    incidents?: boolean;
    intentionalWalk?: boolean;
  };
  incidents: IncidentDetail[];
  ejections: GameEjectionEvent[];
  managerEjections: GameManagerEjectionEvent[];
}) {
  const { batting, inning, bases } = before;
  const pitcherId = lineup[opposite(batting)].startingPitcher.id;
  const automaticOut: AutomaticOutEvent = {
    sequence,
    inning,
    batting,
    slot: before.nextBatter[batting],
    pitcherId,
    afterPlateAppearances: appearances,
  };
  const event: GameAutomaticOutEvent = {
    type: 'automaticOut',
    ...automaticOut,
    fielders: activeFielders(lineup[opposite(batting)]),
    ...(setup?.changes.length ? { substitutions: setup.changes } : {}),
    ...(setup?.runnerRemovals.length ? { runnerRemovals: setup.runnerRemovals } : {}),
  };
  if (setup?.changes.length)
    substitutionLog.push({
      sequence,
      inning,
      batting,
      changes: setup.changes,
      afterPlateAppearances: appearances,
    });
  automaticOuts.push(automaticOut);
  scorecard.recordAutomaticOut(batting, inning, bases, pitcherId);
  const state = applyAutomaticOut(before, lineup).state;
  if (endedHalf(before, state)) {
    scorecard.finishHalf({ batting, inning, bases });
    clubs?.completeHalf(opposite(batting));
  }
  const playFrame = {
    event,
    position: framePosition(state, emptyCount, lineup, Boolean(clubs)),
    lineScore: scorecard.lineScore(),
    boxScore: fieldingBox(scorecard.boxScore(), event),
  };
  syncOppositionPitching(opposition, batting, playFrame.boxScore);
  const frame = state.final
    ? finalFrame(
        playFrame,
        plays,
        runnerPlays,
        injuries.summary(),
        optionalSubstitutions(clubs, substitutionLog),
        optionalIncidents(features, incidents),
        ejections,
        managerEjections,
        automaticOuts,
        opposition,
      )
    : playFrame;
  return { state, frame, finished: state.final };
}

function directIncidentFrame({
  opposition,
  directIncident,
  state,
  count,
  lineup,
  side,
  disengagement,
  preparedAppearance,
  intentionalWalk,
  pitches,
  seed,
  sequence,
  setup,
  scorecard,
  fieldingBox,
  incidents,
  substitutionLog,
  appearances,
  automaticOuts,
  shaken,
  clubs,
  plays,
  runnerPlays,
  injuries,
  ejections,
  managerEjections,
}: {
  opposition?: Record<BattingSide, ObservedOpposition>;
  directIncident: NonNullable<V3Tuning['incidents']> | undefined;
  state: GameState;
  count: Count;
  lineup: ExhibitionFixture;
  side: BattingSide;
  disengagement: { count: number };
  preparedAppearance: boolean;
  intentionalWalk: boolean | undefined;
  pitches: PitchEvent[];
  seed: number;
  sequence: number;
  setup: Parameters<typeof prepareIncident>[0]['setup'];
  scorecard: ReturnType<typeof createScorecard>;
  fieldingBox: ReturnType<typeof fieldingBoxScore>;
  incidents: IncidentDetail[];
  substitutionLog: SubstitutionEvent[];
  appearances: number;
  automaticOuts: AutomaticOutEvent[];
  shaken: ReturnType<typeof createShakenTracker>;
  clubs: ReturnType<typeof createActiveClubs> | undefined;
  plays: PlateAppearanceEvent[];
  runnerPlays: RunnerPlayEvent[];
  injuries: ReturnType<typeof gameInjuries>;
  ejections: GameEjectionEvent[];
  managerEjections: GameManagerEjectionEvent[];
}) {
  if (!directIncident)
    return {
      state,
      count,
      disengagement,
      preparedAppearance,
      intentionalWalk,
      pitches,
      frame: undefined,
      finished: false,
    };
  const prepared = prepareIncident({
    state,
    lineup,
    side,
    disengagement,
    tuning: directIncident,
    seed,
    sequence,
    setup,
    scorecard,
    incidents,
    substitutionLog,
    appearances,
  });
  const ready = preparedIncident(prepared);
  if (!ready)
    return {
      state,
      count,
      disengagement: prepared.disengagement,
      preparedAppearance: true,
      intentionalWalk,
      pitches,
      frame: undefined,
      finished: false,
    };
  const { event, settled } = ready;
  shaken.after(
    state,
    settled.state,
    side,
    lineup[side].startingPitcher,
    scorecard.boxScore,
    sequence,
  );
  const halfEnded = endedHalf(state, settled.state);
  let next = {
    state: settled.state,
    count,
    disengagement: prepared.disengagement,
    preparedAppearance: true,
    intentionalWalk,
    pitches,
  };
  if (halfEnded) {
    scorecard.finishHalf({
      batting: state.batting,
      inning: state.inning,
      bases: settled.stranded,
    });
    next = {
      ...next,
      count: emptyCount,
      disengagement: { count: 0 },
      preparedAppearance: false,
      intentionalWalk: undefined,
      pitches: [],
    };
  }
  const frame = {
    event,
    position: framePosition(next.state, next.count, lineup, Boolean(clubs)),
    lineScore: scorecard.lineScore(),
    boxScore: fieldingBox(scorecard.boxScore(), event),
  };
  syncOppositionPitching(opposition, event.batting, frame.boxScore);
  const finished = next.state.final;
  return {
    ...next,
    frame: finished
      ? finalFrame(
          frame,
          plays,
          runnerPlays,
          injuries.summary(),
          optionalSubstitutions(clubs, substitutionLog),
          incidents,
          ejections,
          managerEjections,
          automaticOuts,
          opposition,
        )
      : frame,
    finished,
  };
}

function resolveIntentionalWalk(
  current: boolean | undefined,
  state: GameState,
  lineup: ExhibitionFixture,
  tuning: V3Tuning,
  enabled: boolean | undefined,
  seed: number,
  sequence: number,
) {
  return (
    current ??
    intentionalWalkDecision(
      state,
      lineup,
      enabled ? tuning.intentionalWalk : undefined,
      randomFor(seed, `${sequence}/intentional-walk`)(),
    )
  );
}

function pitchIncidentsEnabled(enabled: boolean | undefined, intentional: boolean) {
  return Boolean(enabled && !intentional);
}

function prepareIntentionalPitch(
  pitch: ReturnType<typeof playPitch>,
  count: Count,
  intentional: boolean,
): ReturnType<typeof playPitch> {
  if (!intentional) return pitch;
  const ball: PitchEvent = {
    ...pitch.event.pitch,
    umpireCall: undefined,
    x: 1.6,
    outcome: 'ball',
    intentional: true,
  };
  return {
    ...pitch,
    event: { ...pitch.event, pitch: ball },
    next: advanceCount(count, 'ball'),
    bunt: false,
    normalizedMiss: 0,
  };
}

function settleIntentionalWalkSteal(
  settled: ReturnType<typeof settlePitch>,
  before: GameState,
  lineup: ExhibitionFixture,
  pitch: ReturnType<typeof playPitch>,
  appearances: number,
  scorecard: ReturnType<typeof createScorecard>,
  runnerPlays: RunnerPlayEvent[],
  intentional: boolean,
) {
  if (!intentional || settled.event.play?.outcome !== 'walk' || settled.state.final) return settled;
  const decision = intentionalWalkSteal(before, settled.state.bases, pitch, appearances - 1);
  if (!decision) return settled;
  const steal = { ...decision, sequence: settled.event.sequence };
  const moved = applyRunnerPlay(settled.state, steal, lineup);
  runnerPlays.push(steal);
  scorecard.recordRunnerPlay(steal, settled.event.pitcherId);
  if (endedHalf(settled.state, moved.state))
    scorecard.finishHalf({ batting: before.batting, inning: before.inning, bases: moved.stranded });
  return { ...settled, state: moved.state, event: { ...settled.event, runnerPlay: steal } };
}

function intentionalWalkSteal(
  before: GameState,
  bases: GameState['bases'],
  pitch: ReturnType<typeof playPitch>,
  appearances: number,
) {
  const intent = walkStealIntent(before, bases, pitch);
  if (!intent || bases[intent.to - 1]) return undefined;
  return resolveSteal(
    intent,
    pitch.event.pitch,
    pitch.hand,
    before,
    appearances,
    pitch.contactTuning.v3,
    pitch.draw('steal-race'),
  );
}

function unwaivedIncidentTuning(
  tuning: V3Tuning['incidents'],
  preview: ReturnType<typeof playPitch> | undefined,
) {
  return preview ? undefined : tuning;
}
function choosePitch(
  preview: ReturnType<typeof playPitch> | undefined,
  generate: () => ReturnType<typeof playPitch>,
) {
  return preview ?? generate();
}

function requiredV3Tuning(tuning: SimulationTuning) {
  if (!tuning.advanced || !tuning.v3)
    throw new Error('Simulation engine 3 requires advancement and player tuning.');
  return { advanced: tuning.advanced, v3: tuning.v3 };
}
function preparedIncident(prepared: ReturnType<typeof prepareIncident>) {
  return prepared.event && prepared.settled
    ? { event: prepared.event, settled: prepared.settled }
    : undefined;
}

function shouldPrepareAppearance(
  pitches: readonly PitchEvent[],
  features: GameOptions & { incidents?: boolean },
  prepared: boolean,
) {
  return pitches.length === 0 && (!features.incidents || !prepared);
}
function setupForfeit(setup: { forfeit?: BattingSide } | undefined) {
  return setup?.forfeit;
}
function enabledIncidentTuning(features: GameOptions & { incidents?: boolean }, tuning: V3Tuning) {
  return features.incidents ? tuning.incidents : undefined;
}
function appearanceFinished(event: GamePitchEvent, halfEnded: boolean) {
  return Boolean(event.play || halfEnded);
}
function incidentAdvanced(event: GamePitchEvent) {
  return (
    event.runnerPlay?.outcome === 'stolenBase' ||
    event.incident?.actions.some(({ type }) => type === 'advance')
  );
}
function optionalSubstitutions(
  clubs: ReturnType<typeof createActiveClubs> | undefined,
  log: SubstitutionEvent[],
) {
  return clubs ? log : undefined;
}
function optionalIncidents(
  features: GameOptions & { incidents?: boolean },
  incidents: IncidentDetail[],
) {
  return features.incidents ? incidents : undefined;
}

/** Speculate only on a delivered balk; all stage draws are independently keyed. */
function previewDelayedBalk(input: {
  appearances: number;
  incidentTuning: V3Tuning['incidents'];
  fixture: ExhibitionFixture;
  lineup: ExhibitionFixture;
  state: GameState;
  side: BattingSide;
  sequence: number;
  count: Count;
  repertoires: PitchingMatchup;
  scoreTuning: SimulationTuning & {
    v3: V3Tuning;
    advanced: NonNullable<SimulationTuning['advanced']>;
  };
  pitcherBatting?: PitcherBattingTuning;
  clubs?: ReturnType<typeof createActiveClubs>;
  emergency: boolean;
  intentional: boolean;
  shaken?: number;
  previousPitch?: PreviousPitch;
  opposition: ObservedOpposition;
  umpire?: import('#models/umpire').FrozenUmpire;
  completedByPitcher?: ReadonlyMap<string, number>;
}) {
  const { incidentTuning: tuning, fixture, lineup, state, side, sequence } = input;
  if (!tuning?.delayedBalkChance || !state.bases.some(Boolean)) return undefined;
  if (randomFor(fixture.seed, `${sequence}/pre/balk`)() >= tuning.balk) return undefined;
  if (randomFor(fixture.seed, `${sequence}/pre/delayed-balk`)() >= tuning.delayedBalkChance)
    return undefined;
  const generated = playPitch(
    lineup,
    input.repertoires[side],
    input.scoreTuning,
    state,
    input.count,
    sequence,
    input.pitcherBatting,
    input.clubs,
    input.emergency,
    fixture,
    input.shaken,
    input.previousPitch,
    input.appearances,
    input.opposition,
    input.umpire,
    input.completedByPitcher,
  );
  const pitch = prepareIntentionalPitch(generated, input.count, input.intentional);
  const played = previewBalkPlay(pitch, state, lineup, tuning);
  return played && allBalkRunnersAdvanced(state, played, pitch.batter.id) ? pitch : undefined;
}

function allBalkRunnersAdvanced(
  state: GameState,
  play: ResolvedPlay & { balkAdvanced?: readonly string[] },
  batterId: string,
) {
  const reached = (id: string, from: number) =>
    play.scoredPlayerIds.includes(id) ||
    play.bases.indexOf(id) >= from ||
    Boolean(play.balkAdvanced?.includes(id)) ||
    Boolean(play.retirements?.some((out) => out.playerId === id && out.base > from + 1));
  return (
    reached(batterId, 0) &&
    state.bases.every((runner, index) => !runner || reached(runner, index + 1))
  );
}

function previewBalkPlay(
  pitch: ReturnType<typeof playPitch>,
  state: GameState,
  fixture: ExhibitionFixture,
  tuning: NonNullable<V3Tuning['incidents']>,
): (ResolvedPlay & { balkAdvanced?: readonly string[] }) | undefined {
  const { next, batter, offense, defense, bunt, draw, contactTuning } = pitch;
  if (!('result' in next)) return undefined;
  if (next.result === 'strikeout')
    return tuning.uncaughtThirdEnabled
      ? previewBalkThirdStrike(pitch, state, fixture, tuning)
      : undefined;
  if (next.result !== 'inPlay' && next.result !== 'walk' && next.result !== 'hitByPitch')
    return undefined;
  const context = { batterId: batter.id, bases: state.bases, outs: state.outs };
  const decision = pitchContactDecision(pitch, next, undefined, context);
  const triple = attemptTriplePlay(
    decision.outcome,
    decision.contact,
    context,
    contactTuning.advanced?.triplePlay,
    draw('triple-play'),
  );
  const race = forceRaceResolver(
    decision,
    { offense, defense, batter, context, umpireRace: pitch.umpireRace },
    contactTuning.v3,
    draw,
    bunt || triple,
    runnerLead(pitch),
    pitch.safetySqueeze,
    pitch.suicideSqueeze ? (contactTuning.v3.coordinatedTactics?.runnerLeadMs ?? 0) : 0,
  )(context);
  const play = previewResolvedPlay(
    decision,
    triple,
    race?.play,
    context,
    contactTuning.advanced?.advanceForcedRunnersOnGroundout,
    pitch.umpireRace,
  );
  if (next.result !== 'walk' || applyPlay(state, play, fixture).state.final) return play;
  if (pitch.event.pitch.intentional) return previewIntentionalWalkSteal(state, pitch, play);
  return previewBalkWalkLoose(pitch, state, fixture, tuning, play);
}

function previewResolvedPlay(
  decision: Parameters<typeof applyParkGroundError>[0],
  triple: boolean,
  racePlay: ResolvedPlay | undefined,
  context: Parameters<typeof resolveV3Play>[1],
  advanceForcedRunners: boolean | undefined,
  umpireRace?: import('#simulation/decisions/umpires/calls').UmpireRace,
) {
  const cleanDecision = tripleDecision(decision, triple);
  const cleanPlay =
    racePlay ?? resolveV3Play(cleanDecision, context, false, advanceForcedRunners, umpireRace);
  const actualDecision = applyParkGroundError(cleanDecision, cleanPlay);
  return actualDecision === cleanDecision
    ? cleanPlay
    : resolveV3Play(actualDecision, context, false, advanceForcedRunners, umpireRace);
}

function previewIntentionalWalkSteal(
  state: GameState,
  pitch: ReturnType<typeof playPitch>,
  play: ResolvedPlay,
): ResolvedPlay {
  const steal = intentionalWalkSteal(state, play.bases, pitch, 0);
  if (steal?.outcome !== 'stolenBase') return play;
  const bases: [string | null, string | null, string | null] = [...play.bases];
  bases[steal.from - 1] = null;
  bases[steal.to - 1] = steal.runnerId;
  return { ...play, bases };
}

function previewBalkWalkLoose(
  pitch: ReturnType<typeof playPitch>,
  state: GameState,
  fixture: ExhibitionFixture,
  tuning: NonNullable<V3Tuning['incidents']>,
  play: ResolvedPlay,
): ResolvedPlay & { balkAdvanced?: readonly string[] } {
  const failure = loosePitchFailure(
    pitch.defense,
    pitch.event.pitch.outcome,
    true,
    false,
    tuning,
    Boolean(fixture.differentiation?.quirks),
    pitch.draw('loose-pitch')(),
    pitch.event.pitch,
  );
  if (!failure) return play;
  const intent = walkStealIntent(state, play.bases, pitch);
  const movement = looseRaces(
    { bases: play.bases, outs: state.outs },
    tuning,
    pitch,
    intent ? [intent.from] : [],
  );
  const scored = movement.actions.flatMap((action) =>
    action.type === 'advance' && action.to === 4 ? [action.runnerId] : [],
  );
  const balkAdvanced = [
    pitch.batter.id,
    ...state.bases.filter((id): id is string => Boolean(id)),
  ].filter((id) => {
    const original = id === pitch.batter.id ? 0 : state.bases.indexOf(id) + 1;
    return (
      play.bases.indexOf(id) >= original ||
      movement.actions.some(
        (action) =>
          action.runnerId === id &&
          (action.type === 'advance' ? action.to : action.from) > original,
      )
    );
  });
  return {
    ...play,
    bases: movement.bases,
    scoredPlayerIds: [...play.scoredPlayerIds, ...scored],
    balkAdvanced,
  };
}

function previewBalkThirdStrike(
  pitch: ReturnType<typeof playPitch>,
  state: GameState,
  fixture: ExhibitionFixture,
  tuning: NonNullable<V3Tuning['incidents']>,
): ResolvedPlay | undefined {
  const failure = loosePitchFailure(
    pitch.defense,
    pitch.event.pitch.outcome,
    state.bases.some(Boolean),
    true,
    tuning,
    Boolean(fixture.differentiation?.quirks),
    pitch.draw('loose-pitch')(),
    pitch.event.pitch,
  );
  if (
    !failure ||
    !uncaughtThirdStrikeEligibility({ bases: state.bases, outs: state.outs as 0 | 1 | 2 })
      .mayAttemptFirst
  )
    return undefined;
  const { advances, safe } = decideUncaughtThird(pitch, state.bases, true, failure, tuning);
  const result = resolveUncaughtThirdStrike(
    { bases: state.bases, outs: state.outs as 0 | 1 | 2 },
    pitch.batter.id,
    safe,
    advances,
  );
  return {
    outcome: result.outcome,
    bases: result.bases,
    outsRecorded: result.outsRecorded,
    scoredPlayerIds: result.scoredPlayerIds,
  };
}

function settleWalkLoosePitch(settled: ReturnType<typeof settlePitch>, input: PitchResolution) {
  const {
    state: before,
    incidentEnabled: enabled,
    tuning: policy,
    active: lineup,
    pitch,
    event: eventWithDefense,
    plays,
    scorecard,
    incidents,
    runnerPlays,
  } = input;
  const tuning = policy.incidents;
  if (settled.event.play?.outcome !== 'walk' || settled.state.final) return settled;
  if (enabled && tuning) {
    const failure = loosePitchFailure(
      pitch.defense,
      eventWithDefense.pitch.outcome,
      true,
      false,
      tuning,
      Boolean(lineup.differentiation?.quirks),
      pitch.draw('loose-pitch')(),
      eventWithDefense.pitch,
    );
    if (failure) {
      const intent = walkStealIntent(before, settled.state.bases, pitch);
      const moved = applyLooseMovement(
        settled.state,
        lineup,
        failure,
        eventWithDefense.sequence,
        plays.length,
        pitch.defense,
        scorecard,
        incidents,
        looseRaces(settled.state, tuning, pitch, intent ? [intent.from] : []),
        runnerPlays,
        intent,
        pitch.homeSteal,
      );
      settled = {
        ...settled,
        state: moved.state,
        event: {
          ...settled.event,
          incident: moved.detail,
          ...(moved.steal && { runnerPlay: moved.steal }),
        },
      };
      return settled;
    }
  }
  return settleHomeSteal(input, settled.state, settled.count, settled.event) ?? settled;
}

function walkStealIntent(
  before: GameState,
  after: GameState['bases'],
  pitch: ReturnType<typeof playPitch>,
) {
  if (pitch.bunt || !isTaken(pitch.event.pitch)) return undefined;
  const intent = chooseSteal(
    before,
    pitch.offense,
    pitch.defense,
    pitch.contactTuning.v3,
    pitch.draw('steal-intent'),
    pitch.quirksEnabled,
  );
  return intent && after[intent.from - 1] === intent.runnerId ? intent : undefined;
}

function createInGameForfeit({
  state,
  count,
  lineup,
  clubs,
  fieldingBox,
  scorecard,
  fixture,
  plays,
  automaticOuts,
  runnerPlays,
  substitutionLog,
  injuries,
  ejections,
  managerEjections,
  losingSide,
}: {
  state: GameState;
  count: typeof emptyCount;
  lineup: ExhibitionFixture;
  clubs: ReturnType<typeof createActiveClubs> | undefined;
  fieldingBox: ReturnType<typeof fieldingBoxScore>;
  scorecard: ReturnType<typeof createScorecard>;
  fixture: ExhibitionFixture;
  plays: PlateAppearanceEvent[];
  automaticOuts: AutomaticOutEvent[];
  runnerPlays: RunnerPlayEvent[];
  substitutionLog: SubstitutionEvent[];
  injuries: ReturnType<typeof gameInjuries>;
  ejections: GameEjectionEvent[];
  managerEjections: GameManagerEjectionEvent[];
  losingSide: BattingSide;
}) {
  const position = framePosition(state, count, lineup, Boolean(clubs));
  const box = fieldingBox(scorecard.boxScore());
  const forfeit: GameForfeit = {
    losingSide: losingSide,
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
      ...(automaticOuts.length && { automaticOuts }),
      runnerPlays,
      substitutions: substitutionLog,
      ...injuries.summary(),
      ...(ejections.length && { ejections }),
      ...(managerEjections.length && { managerEjections }),
    },
  };
}

function prepareIncident(input: {
  state: GameState;
  lineup: ExhibitionFixture;
  side: BattingSide;
  disengagement: { count: number };
  tuning: NonNullable<V3Tuning['incidents']>;
  seed: number;
  sequence: number;
  setup:
    | {
        changes: readonly GameSubstitution[];
        runnerRemovals?: readonly RunnerRemoval[];
      }
    | undefined;
  scorecard: ReturnType<typeof createScorecard>;
  incidents: IncidentDetail[];
  substitutionLog: SubstitutionEvent[];
  appearances: number;
}) {
  const {
    state,
    lineup,
    side,
    disengagement,
    tuning,
    seed,
    sequence,
    setup,
    scorecard,
    incidents,
    substitutionLog,
    appearances,
  } = input;
  const decision = decidePrePitchIncident(
    state,
    lineup[side],
    disengagement,
    lineup.rules.disengagementLimit ?? null,
    tuning,
    (stage) => randomFor(seed, `${sequence}/pre/${stage}`)(),
    Boolean(lineup.differentiation?.quirks),
    lineup[state.batting],
  );
  if (!decision.detail) return { disengagement: decision.disengagement };
  const detail = { ...decision.detail, sequence, afterPlateAppearances: appearances };
  const settled = applyPrePitchIncident(state, detail, lineup);
  const event: GamePrePitchEvent = {
    type: 'prePitch',
    sequence,
    inning: state.inning,
    batting: state.batting,
    batterId: batterAt(lineup[state.batting], state.nextBatter[state.batting])!.id,
    pitcherId: detail.pitcherId,
    fielders: activeFielders(lineup[side]),
    incident: settled.credited,
    ...(setup?.changes.length ? { substitutions: setup.changes } : {}),
    ...(setup?.runnerRemovals?.length ? { runnerRemovals: setup.runnerRemovals } : {}),
  };
  if (setup?.changes.length)
    substitutionLog.push({
      sequence,
      inning: state.inning,
      batting: state.batting,
      changes: setup.changes,
      afterPlateAppearances: appearances,
    });
  scorecard.recordIncident(
    settled.credited,
    state.bases,
    settled.stranded,
    settled.scoredPlayerIds,
  );
  incidents.push(settled.credited);
  return { disengagement: decision.disengagement, event, settled };
}

function gameInjuries(
  fixture: ExhibitionFixture,
  clubs: ReturnType<typeof createActiveClubs> | undefined,
  emergency: boolean,
  tuning?: InjuryTuning,
) {
  const factors = new Map<string, number>();
  for (const team of [fixture.away, fixture.home]) {
    for (const player of [
      ...team.lineup,
      team.startingPitcher,
      ...(team.available?.bench ?? []),
      ...(team.available?.relief ?? []),
    ])
      if (player.injuryDurationFactor) factors.set(player.id, player.injuryDurationFactor);
  }
  return createInjuryLog(
    fixture.seed,
    clubs && emergency ? tuning : undefined,
    clubs?.injure,
    clubs?.fatigueInjuryChance,
    (id) => factors.get(id) ?? 1,
    Boolean(fixture.differentiation?.quirks),
  );
}

function requireEjectionSubstitutions(
  fixture: ExhibitionFixture,
  tuning: ReturnType<typeof requiredV3Tuning>['v3'],
  clubs: ReturnType<typeof createActiveClubs> | undefined,
) {
  if ((tuning.hothead || tuning.newQuirks) && fixture.differentiation?.quirks && !clubs)
    throw new Error('Player ejections require active roster substitutions.');
}

function recordForfeitChanges(
  setup: { changes: readonly GameSubstitution[] } | undefined,
  state: GameState,
  sequence: number,
  afterPlateAppearances: number,
  log: SubstitutionEvent[],
) {
  if (setup?.changes.length)
    log.push({
      sequence,
      inning: state.inning,
      batting: state.batting,
      afterPlateAppearances,
      changes: setup.changes,
    });
}

function withStrikeoutCredit(
  event: GamePitchEvent,
  state: GameState,
  clubs: ReturnType<typeof createActiveClubs> | undefined,
): GamePitchEvent {
  const strikeoutBatterId = clubs?.strikeoutBatterId(state.batting, event.batterId);
  return strikeoutBatterId ? { ...event, strikeoutBatterId } : event;
}

function recordEjection(
  event: GamePitchEvent,
  pitch: ReturnType<typeof playPitch>,
  fixture: ExhibitionFixture,
  tuning: ReturnType<typeof requiredV3Tuning>['v3'],
  clubs: ReturnType<typeof createActiveClubs> | undefined,
  afterPlateAppearances: number,
  ejections: GameEjectionEvent[],
  managerEjections: GameManagerEjectionEvent[],
  umpireArguments: import('#models/umpire').UmpireArgument[],
  umpirePolicy: import('#simulation/models/umpire-policy').UmpirePolicy | undefined,
): GamePitchEvent {
  const volatile = volatileEjection({
    event,
    batter: pitch.batter,
    pitcher: pitch.defense.startingPitcher,
    enabled: Boolean(fixture.differentiation?.quirks),
    seed: fixture.seed,
    tuning: tuning.newQuirks,
    doldrums: Boolean(tuning.doldrums),
    offense: pitch.offense,
    defense: pitch.defense,
  });
  if (!volatile && fixture.umpire && umpirePolicy) {
    // A runner play can follow a taken pitch. Check calls until someone argues.
    for (const call of [
      event.play?.umpireCall,
      ...(event.play?.umpireCalls ?? []),
      event.incident?.umpireCall,
      event.runnerPlay?.umpireCall,
      event.pitch.umpireCall,
    ]) {
      if (!call) continue;
      const before = umpireArguments.length;
      const result = recordUmpireArgument(
        event,
        pitch,
        fixture,
        clubs,
        afterPlateAppearances,
        ejections,
        managerEjections,
        umpireArguments,
        umpirePolicy,
        call,
      );
      if (umpireArguments.length !== before) return result;
    }
    return event;
  }
  const ejection =
    volatile ??
    hotheadEjection({
      event,
      batter: pitch.batter,
      pitcher: pitch.defense.startingPitcher,
      quirksEnabled: Boolean(fixture.differentiation?.quirks),
      seed: fixture.seed,
      tuning: tuning.hothead,
    });
  if (!ejection) return event;
  return applyPlayerEjection(
    event,
    ejection,
    fixture,
    clubs,
    afterPlateAppearances,
    ejections,
    managerEjections,
  );
}

function applyPlayerEjection(
  event: GamePitchEvent,
  ejection: import('#models/game-result').GameEjection,
  fixture: ExhibitionFixture,
  clubs: ReturnType<typeof createActiveClubs> | undefined,
  afterPlateAppearances: number,
  ejections: GameEjectionEvent[],
  managerEjections: GameManagerEjectionEvent[],
  umpire?: {
    call: import('#models/umpire').UmpireCall;
    advice: number;
    policy: import('#simulation/models/umpire-policy').UmpirePolicy;
    log: import('#models/umpire').UmpireArgument[];
  },
): GamePitchEvent {
  const manager = clubs?.effectiveTeam(ejection.side) ?? fixture[ejection.side];
  const managerInput = {
    ...manager,
    managerAbsent: clubs ? !clubs.managerPresent(ejection.side) : manager.managerAbsent,
  };
  if (
    mediatorPreventsPlayerEjection({
      playerEjection: ejection,
      manager: managerInput,
      seed: fixture.seed,
      sequence: event.sequence,
    })
  )
    return event;
  clubs?.eject(ejection);
  ejections.push({
    ...ejection,
    sequence: event.sequence,
    inning: event.inning,
    batting: event.batting,
    afterPlateAppearances,
  });
  const response = managerHotheadEjection({
    playerEjection: ejection,
    manager: managerInput,
    seed: fixture.seed,
    sequence: event.sequence,
  });
  if (response) {
    const calmed =
      umpire &&
      randomFor(fixture.seed, event.sequence + '/umpire-bench-calm/' + response.managerId)() <
        Math.max(0, umpire.advice) * umpire.policy.adviceLimit;
    if (umpire && (calmed || clubs))
      umpire.log.push({
        sequence: event.sequence,
        side: ejection.side,
        actorId: response.managerId,
        actor: 'manager',
        call: umpire.call,
        outcome: calmed ? 'calmed' : 'ejected',
        benchAdvice: umpire.advice,
      });
    if (!calmed && clubs?.ejectManager(response.side)) {
      const acting = clubs.effectiveTeam(response.side).coaching?.bench;
      const notice = {
        ...response,
        ...(acting && { actingCoachId: acting.id, actingCoachName: acting.name }),
      };
      managerEjections.push({
        ...notice,
        sequence: event.sequence,
        inning: event.inning,
        batting: event.batting,
        afterPlateAppearances,
      });
      return { ...event, ejection, managerEjection: notice };
    }
  }
  return { ...event, ejection };
}

interface UmpireArgumentSituation {
  event: GamePitchEvent;
  pitch: ReturnType<typeof playPitch>;
  fixture: ExhibitionFixture;
  clubs: ReturnType<typeof createActiveClubs> | undefined;
  afterPlateAppearances: number;
  ejections: GameEjectionEvent[];
  managerEjections: GameManagerEjectionEvent[];
  log: import('#models/umpire').UmpireArgument[];
  policy: import('#simulation/models/umpire-policy').UmpirePolicy;
  call: import('#models/umpire').UmpireCall;
}

function umpireParticipant(
  pitch: ReturnType<typeof playPitch>,
  call: import('#models/umpire').UmpireCall,
) {
  const battingDisadvantaged =
    call.kind === 'pitch' ? call.ruling === 'calledStrike' : call.ruling === 'out';
  if (call.kind === 'pitch')
    return {
      battingDisadvantaged,
      player: battingDisadvantaged ? pitch.batter : pitch.defense.startingPitcher,
      role: battingDisadvantaged ? ('batter' as const) : ('pitcher' as const),
    };
  const receiver = (['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'] as const)
    .map((position) => fielderAt(pitch.defense, position))
    .find((p) => p?.id === call.fielderId);
  return {
    battingDisadvantaged,
    player: battingDisadvantaged
      ? pitch.offense.lineup.find(({ id }) => id === call.runnerId)
      : receiver,
    role: battingDisadvantaged ? ('runner' as const) : ('fielder' as const),
  };
}

function umpireArgumentRoll(input: UmpireArgumentSituation, stage: string, id: string) {
  return randomFor(
    input.fixture.seed,
    `${input.event.sequence}/umpire-argument/${input.call.kind}/${stage}/${id}`,
  );
}

function playerUmpireArgument(
  input: UmpireArgumentSituation,
  side: BattingSide,
  participant: ReturnType<typeof umpireParticipant>,
  advice: number,
): GamePitchEvent | undefined {
  const {
    event,
    fixture,
    clubs,
    call,
    policy,
    log,
    afterPlateAppearances,
    ejections,
    managerEjections,
  } = input;
  const { player, role } = participant;
  if (
    !fixture.differentiation?.quirks ||
    !player ||
    !arguesCall(
      call,
      player,
      fixture.umpire!,
      policy,
      umpireArgumentRoll(input, 'player', player.id),
    )
  )
    return;
  const ejection = { side, playerId: player.id, role, reason: 'arguingCall' } as const;
  const ejected = argumentEjection(policy, 0, umpireArgumentRoll(input, 'ejection', player.id));
  const index = log.length;
  log.push({
    sequence: event.sequence,
    side,
    actorId: player.id,
    actor: 'player',
    call,
    outcome: ejected ? 'ejected' : 'argued',
    benchAdvice: advice,
  });
  if (!ejected) return event;
  const result = applyPlayerEjection(
    event,
    ejection,
    fixture,
    clubs,
    afterPlateAppearances,
    ejections,
    managerEjections,
    { call, advice, policy, log },
  );
  if (!result.ejection) log[index] = { ...log[index]!, outcome: 'calmed' };
  return result;
}

function managerArgumentOutcome(ejected: boolean, wouldEject: boolean, remainsEjected: boolean) {
  if (ejected) return 'ejected' as const;
  return wouldEject && !remainsEjected ? ('calmed' as const) : ('argued' as const);
}

function managerUmpireArgument(
  input: UmpireArgumentSituation,
  side: BattingSide,
  advice: number,
): GamePitchEvent {
  const { event, fixture, clubs, call, policy, log, afterPlateAppearances, managerEjections } =
    input;
  const manager = clubs?.effectiveTeam(side) ?? fixture[side];
  const managerAbsent = clubs ? !clubs.managerPresent(side) : manager.managerAbsent;
  const id = manager.managerStrategy?.managerId;
  const hothead = managerQuirkStrength(manager.managerQuirks, 'hothead');
  if (
    !id ||
    managerAbsent ||
    !manager.managerQuirkTuning?.hothead ||
    !hothead ||
    managerQuirkStrength(manager.managerQuirks, 'mediator')
  )
    return event;
  if (
    !arguesCall(
      call,
      { quirks: [{ key: 'hothead', strength: hothead }] },
      fixture.umpire!,
      policy,
      umpireArgumentRoll(input, 'manager', id),
    )
  )
    return event;
  const roll = umpireArgumentRoll(input, 'manager-ejection', id)();
  const wouldEject = argumentEjection(policy, 0, () => roll);
  const remainsEjected = argumentEjection(policy, advice, () => roll);
  const ejected = remainsEjected && Boolean(clubs?.ejectManager(side));
  log.push({
    sequence: event.sequence,
    side,
    actorId: id,
    actor: 'manager',
    call,
    outcome: managerArgumentOutcome(ejected, wouldEject, remainsEjected),
    benchAdvice: advice,
  });
  if (!ejected || !clubs) return event;
  const acting = clubs.effectiveTeam(side).coaching?.bench;
  const notice = {
    side,
    managerId: id,
    reason: 'arguingCall' as const,
    ...(acting && { actingCoachId: acting.id, actingCoachName: acting.name }),
  };
  managerEjections.push({
    ...notice,
    sequence: event.sequence,
    inning: event.inning,
    batting: event.batting,
    afterPlateAppearances,
  });
  return { ...event, managerEjection: notice };
}

function recordUmpireArgument(
  event: GamePitchEvent,
  pitch: ReturnType<typeof playPitch>,
  fixture: ExhibitionFixture,
  clubs: ReturnType<typeof createActiveClubs> | undefined,
  afterPlateAppearances: number,
  ejections: GameEjectionEvent[],
  managerEjections: GameManagerEjectionEvent[],
  log: import('#models/umpire').UmpireArgument[],
  policy: import('#simulation/models/umpire-policy').UmpirePolicy,
  call: import('#models/umpire').UmpireCall,
): GamePitchEvent {
  if (!fixture.umpire || !fixture.differentiation?.quirks) return event;
  const participant = umpireParticipant(pitch, call);
  const side = participant.battingDisadvantaged
    ? event.batting
    : event.batting === 'away'
      ? 'home'
      : 'away';
  const manager = clubs?.effectiveTeam(side) ?? fixture[side];
  const advice =
    manager.actingCoachId && manager.actingCoachId === manager.coaching?.bench?.id
      ? 0
      : (fixture.umpire.advice?.[side].bench ?? 0);
  const input = {
    event,
    pitch,
    fixture,
    clubs,
    afterPlateAppearances,
    ejections,
    managerEjections,
    log,
    policy,
    call,
  };
  return (
    playerUmpireArgument(input, side, participant, advice) ??
    managerUmpireArgument(input, side, advice)
  );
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
  count: Count,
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
  const prepared = clubs.prepare(state, betweenBatters, injured, count);
  const setup = { ...prepared, runnerRemovals: clubs.takeRunnerRemovals() };
  return { setup, lineup: clubs.fixture() };
}

function recordedPitchEvent(
  { event, defense }: ReturnType<typeof playPitch>,
  setup:
    | {
        changes: readonly GameSubstitution[];
        runnerRemovals?: readonly RunnerRemoval[];
      }
    | undefined,
  afterPlateAppearances: number,
  log: SubstitutionEvent[],
): GamePitchEvent {
  if (!setup) return event;
  const { changes } = setup;
  const defended: GamePitchEvent = {
    ...event,
    pitcherId: defense.startingPitcher.id,
    fielders: activeFielders(defense),
    ...(setup.runnerRemovals?.length ? { runnerRemovals: setup.runnerRemovals } : {}),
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
  incidents?: IncidentDetail[],
  ejections?: GameEjectionEvent[],
  managerEjections?: GameManagerEjectionEvent[],
  automaticOuts?: AutomaticOutEvent[],
  oppositionEvidence?: Record<BattingSide, ObservedOpposition>,
): GameFrame {
  return {
    ...frame,
    result: {
      ...frame.boxScore,
      plays,
      ...(automaticOuts?.length && { automaticOuts }),
      ...(oppositionEvidence && { oppositionEvidence }),
      runnerPlays,
      ...(incidents && { incidents }),
      ...(substitutions && { substitutions }),
      ...(ejections?.length && { ejections }),
      ...(managerEjections?.length && { managerEjections }),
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
  readonly incidents: IncidentDetail[];
  readonly incidentEnabled: boolean;
  readonly tuning: V3Tuning;
  readonly firstBaseCarryDistance?: number;
}

function obstructionPolicy(event: GamePitchEvent, tuning: V3Tuning) {
  return event.pitch.catcherInterference ? undefined : tuning.obstruction;
}

function settlePitch(input: PitchResolution) {
  const {
    scorecard,
    active,
    pitch,
    event,
    state,
    pitches,
    plays,
    runnerPlays,
    incidents,
    incidentEnabled,
    tuning,
    firstBaseCarryDistance,
  } = input;
  const { next, offense, defense, batter, bunt, draw, contactTuning } = pitch;
  const foulCatch = resolveFoulCatch(input);
  const early = settleBeforeContact(
    {
      scorecard,
      active,
      pitch,
      event,
      state,
      pitches,
      plays,
      runnerPlays,
      incidents,
      incidentEnabled,
      tuning,
      firstBaseCarryDistance,
    },
    foulCatch,
  );
  if (early) return early;

  const context = { batterId: batter.id, bases: state.bases, outs: state.outs };
  const decision = pitchContactDecision(pitch, next, foulCatch, context);
  const coordinated = !bunt
    ? coordinateCatch({ ...decision, context, offense, defense }, contactTuning.v3, draw)
    : undefined;
  const triple = attemptTriplePlay(
    decision.outcome,
    decision.contact,
    context,
    contactTuning.advanced?.triplePlay,
    draw('triple-play'),
  );
  const resolvedDecision = tripleDecision(decision, triple);
  const raceFor = forceRaceResolver(
    decision,
    { offense, defense, batter, context, umpireRace: pitch.umpireRace },
    tuning,
    draw,
    bunt || triple,
    runnerLead(pitch),
    pitch.safetySqueeze,
    pitch.suicideSqueeze ? (tuning.coordinatedTactics?.runnerLeadMs ?? 0) : 0,
  );
  const race = raceFor(context);
  const advanceForcedRunners = contactTuning.advanced?.advanceForcedRunnersOnGroundout;
  const cleanPlay =
    coordinated?.play ??
    race?.play ??
    resolveV3Play(resolvedDecision, context, false, advanceForcedRunners, pitch.umpireRace);
  const actualDecision = applyParkGroundError(resolvedDecision, cleanPlay);
  const appeal = pitchAppeal(
    pitch,
    decision,
    context,
    cleanPlay,
    bunt || Boolean(coordinated),
    actualDecision !== resolvedDecision,
  );
  const selected = selectedPlay(
    actualDecision,
    resolvedDecision,
    cleanPlay,
    appeal,
    context,
    advanceForcedRunners,
  );
  const playResult = resolveCatcherInterference(
    selected,
    context,
    Boolean(event.pitch.catcherInterference),
  );
  const contact =
    playResult.outcome === 'catcherInterference'
      ? undefined
      : (coordinated?.contact ??
        appeal?.contact ??
        (actualDecision === resolvedDecision
          ? annotateParkGroundMuff(
              resolvedDecision,
              cleanPlay,
              contactWithForceRace(decision.contact, race),
            )
          : actualDecision.contact));
  const obstruction = resolveObstruction(
    {
      play: playResult,
      contact,
      context,
      offense,
      defense,
      timing: tuning.forceRace,
      policy: obstructionPolicy(event, tuning),
    },
    draw('obstruction'),
  );
  const resolved = applyPlay(state, obstruction.play, active);
  const play = appearance(
    event,
    pitches,
    state,
    resolved.credited,
    obstruction.contact,
    firstBaseCarryDistance,
    tuning.recordBallMotion,
    pitch.parkContext,
  );
  plays.push(play);
  scorecard.record(
    play,
    {
      basesBefore: state.bases,
      outsBefore: state.outs,
      basesAfter: resolved.credited.bases,
      reconstruct: (bases, outs) =>
        (playResult.outcome === 'catcherInterference' && event.pitch.catcherInterference === 'swing'
          ? resolvePlay('groundout', { batterId: batter.id, bases })
          : undefined) ??
        raceFor({ batterId: batter.id, bases, outs }, true)?.play ??
        resolveV3Play(
          coordinated ? { outcome: decision.outcome, contact: decision.contact } : resolvedDecision,
          { batterId: batter.id, bases, outs },
          true,
          advanceForcedRunners,
        ),
    },
    event.pitcherId,
  );
  return settleCompletedPitch(input, resolved, play);
}

function settleCompletedPitch(
  input: PitchResolution,
  resolved: ReturnType<typeof applyPlay>,
  play: PlateAppearanceEvent,
) {
  const { event, state: before, scorecard } = input;
  const { state } = resolved;
  if (endedHalf(before, state))
    scorecard.finishHalf({
      batting: before.batting,
      inning: before.inning,
      bases: resolved.credited.bases,
    });
  const liveTip = settleThirdStrikeTip(input, state, play);
  if (liveTip) return liveTip;
  const homeSteal =
    play.outcome === 'walk'
      ? undefined
      : settleHomeSteal(input, state, emptyCount, {
          ...event,
          play,
          ...(play.contact && { contact: play.contact }),
        });
  if (homeSteal) return homeSteal;
  return {
    state,
    count: emptyCount,
    event: { ...event, play, ...(play.contact && { contact: play.contact }) },
  };
}

function settleThirdStrikeTip(
  input: PitchResolution,
  stateAfter: GameState,
  play: PlateAppearanceEvent,
) {
  const { event, state, pitch, tuning } = input;
  const coordinated =
    pitch.hitAndRun &&
    ['swingingStrike', 'foulTip'].includes(event.pitch.outcome) &&
    play.outcome === 'strikeout';
  if ((!coordinated && event.pitch.outcome !== 'foulTip') || endedHalf(state, stateAfter)) return;
  const intent = coordinated
    ? pitch.hitAndRun
    : chooseSteal(
        state,
        pitch.offense,
        pitch.defense,
        tuning,
        pitch.draw('steal-intent'),
        pitch.quirksEnabled,
      );
  if (!intent) return;
  const steal = settleOrdinarySteal({ ...input, state: stateAfter }, intent, emptyCount);
  return { ...steal, event: { ...steal.event, play } };
}

function settleBeforeContact(input: PitchResolution, foulCatch: ReturnType<typeof caughtFoul>) {
  const { active, pitch, event, state, incidentEnabled, tuning } = input;
  const { next, offense, defense, bunt, draw } = pitch;
  const third = tryUncaughtThird(input);
  if (third) return third;
  if ('count' in next && !foulCatch) {
    const intent =
      pitch.hitAndRun &&
      (isTaken(event.pitch) ||
        event.pitch.outcome === 'swingingStrike' ||
        event.pitch.outcome === 'foulTip')
        ? pitch.hitAndRun
        : !bunt && (isTaken(event.pitch) || event.pitch.outcome === 'foulTip')
          ? chooseSteal(state, offense, defense, tuning, draw('steal-intent'), pitch.quirksEnabled)
          : undefined;
    const loose =
      incidentEnabled &&
      tuning.incidents &&
      loosePitchFailure(
        defense,
        event.pitch.outcome,
        state.bases.some(Boolean),
        false,
        tuning.incidents,
        Boolean(active.differentiation?.quirks),
        draw('loose-pitch')(),
        event.pitch,
      );
    if (loose) return settleLooseDuringCount(input, loose, next.count, intent);
    const homeSteal = settleHomeSteal(input, state, next.count, event);
    if (homeSteal) return homeSteal;
    if (!intent) return { state, count: next.count, event };
    return settleOrdinarySteal(input, intent, next.count);
  }

  return undefined;
}

function adjudicateHomeSteal(
  raw: NonNullable<ReturnType<typeof homeStealIncident>>,
  race: ReturnType<typeof playPitch>['umpireRace'],
  runner: string | null,
  draw: (stage: string) => () => number,
) {
  const timing = raw.homeStealTiming;
  if (!race || !timing || !runner || raw.kind !== 'stealHome') return raw;
  const call = homeCall(
    runner,
    timing.runnerMs,
    timing.tagMs,
    race.umpire,
    race.policy,
    race.sequence,
    draw('umpire-steal-home'),
    raw.catcherId,
  );
  return {
    ...raw,
    umpireCall: call,
    actions:
      call.ruling === 'out'
        ? [{ type: 'out' as const, runnerId: runner, from: 3 as const, at: 4 as const }]
        : [{ type: 'advance' as const, runnerId: runner, from: 3 as const, to: 4 as const }],
    defense: raw.defense.map((touch) => ({
      ...touch,
      retires: call.ruling === 'out' ? runner : undefined,
    })),
  };
}

function settleHomeSteal(
  input: PitchResolution,
  state: GameState,
  count: typeof emptyCount,
  event: GamePitchEvent,
) {
  const { pitch, tuning, active, scorecard, incidents, plays } = input;
  const policy = tuning.coordinatedTactics?.homeSteal;
  const race = tuning.catcherRace;
  if (
    !pitch.homeSteal ||
    !policy ||
    !race ||
    state.final ||
    state.batting !== input.state.batting ||
    state.bases[2] !== pitch.homeSteal
  )
    return;
  const outcome = event.pitch.outcome;
  if (!['ball', 'calledStrike', 'swingingStrike', 'foulTip'].includes(outcome)) return;
  const raw = homeStealIncident(
    state,
    pitch.offense,
    pitch.defense,
    policy,
    race,
    event.pitch,
    pitch.draw('home-steal-race'),
    pitch.suicideSqueeze ? (tuning.coordinatedTactics?.runnerLeadMs ?? 0) : 0,
    { policy: tuning.homePlateBlock, roll: pitch.draw('steal-plate-block') },
  );
  if (!raw) return;
  const adjudicated = adjudicateHomeSteal(raw, pitch.umpireRace, state.bases[2], pitch.draw);
  const incident = {
    ...adjudicated,
    sequence: event.sequence,
    afterPlateAppearances: plays.length,
  };
  const moved = applyPrePitchIncident(state, incident, active);
  scorecard.recordIncident(moved.credited, state.bases, moved.stranded, moved.scoredPlayerIds);
  incidents.push(moved.credited);
  const ended = endedHalf(state, moved.state);
  if (ended)
    scorecard.finishHalf({ batting: state.batting, inning: state.inning, bases: moved.stranded });
  return {
    state: moved.state,
    count: ended ? emptyCount : count,
    event: { ...event, incident: moved.credited },
  };
}

function settleOrdinarySteal(
  input: PitchResolution,
  intent: NonNullable<ReturnType<typeof chooseSteal>>,
  nextCount: typeof emptyCount,
) {
  const { scorecard, active, pitch, event, state, plays, runnerPlays, tuning, pitches } = input;
  const { draw } = pitch;
  const raw = resolveSteal(
    intent,
    event.pitch,
    pitch.hand,
    state,
    plays.length,
    tuning,
    draw('steal-race'),
  );
  const decision = adjudicateSteal(
    raw,
    pitch.umpireRace && { ...pitch.umpireRace, roll: draw('umpire-steal-base') },
    pitch.defense,
  );
  const interference = pitch.contactTuning.v3.coordinatedAir?.batterInterferenceChance;
  // A successful initial throw retires the runner and the batter remains at bat.
  if (
    decision.thrown &&
    isTaken(event.pitch) &&
    decision.outcome !== 'caughtStealing' &&
    interference &&
    draw('batter-interference')() < interference
  ) {
    const raw = {
      ...resolvePlay('batterInterference', { batterId: event.batterId, bases: state.bases }),
      retirements: [{ playerId: event.batterId, base: 1 as const }],
    };
    const moved = applyPlay(state, raw, active);
    const play: PlateAppearanceEvent = {
      ...appearance(event, pitches, state, moved.credited, undefined),
      defense: [{ fielder: 'C', at: { kind: 'position' }, retires: event.batterId }],
    };
    plays.push(play);
    scorecard.record(
      play,
      {
        basesBefore: state.bases,
        outsBefore: state.outs,
        basesAfter: moved.credited.bases,
        reconstruct: (bases) =>
          resolvePlay('batterInterference', { batterId: event.batterId, bases }),
      },
      event.pitcherId,
    );
    if (endedHalf(state, moved.state))
      scorecard.finishHalf({
        batting: state.batting,
        inning: state.inning,
        bases: moved.credited.bases,
      });
    return { state: moved.state, count: emptyCount, event: { ...event, play } };
  }
  const steal = event.pitcherId ? { ...decision, sequence: event.sequence } : decision;
  let moved = applyRunnerPlay(state, steal, active);
  runnerPlays.push(steal);
  scorecard.recordRunnerPlay(steal, event.pitcherId);
  const follower =
    steal.outcome === 'stolenBase'
      ? doubleStealFollower(
          state,
          intent,
          tuning.incidents?.doubleStealAttempt,
          draw('double-steal-intent'),
        )
      : undefined;
  const followingPlay: RunnerPlayEvent | undefined = follower && {
    ...follower,
    inning: state.inning,
    batting: state.batting,
    outcome: 'stolenBase',
    thrown: false,
    defense: [],
    afterPlateAppearances: plays.length,
    ...(event.pitcherId && { sequence: event.sequence }),
  };
  if (followingPlay) {
    moved = applyRunnerPlay(moved.state, followingPlay, active);
    runnerPlays.push(followingPlay);
    scorecard.recordRunnerPlay(followingPlay, event.pitcherId);
  }
  const ended = endedHalf(state, moved.state);
  if (ended)
    scorecard.finishHalf({ batting: state.batting, inning: state.inning, bases: moved.stranded });
  return {
    state: moved.state,
    count: ended ? emptyCount : nextCount,
    event: { ...event, runnerPlay: steal, ...(followingPlay && { runnerPlays: [followingPlay] }) },
  };
}

function tryUncaughtThird(input: PitchResolution) {
  const {
    scorecard,
    active,
    pitch,
    event,
    state,
    pitches,
    plays,
    incidents,
    incidentEnabled,
    tuning,
  } = input;
  const { next, defense, draw } = pitch;
  if (
    incidentEnabled &&
    tuning.incidents?.uncaughtThirdEnabled &&
    'result' in next &&
    next.result === 'strikeout'
  ) {
    const failure = loosePitchFailure(
      defense,
      event.pitch.outcome,
      state.bases.some(Boolean),
      true,
      tuning.incidents,
      Boolean(active.differentiation?.quirks),
      draw('loose-pitch')(),
      event.pitch,
    );
    if (failure)
      return settleUncaughtThird({
        scorecard,
        active,
        pitch,
        event,
        state,
        pitches,
        plays,
        incidents,
        failure,
        tuning: tuning.incidents,
      });
  }
  return undefined;
}

function settleLooseDuringCount(
  input: PitchResolution,
  loose: 'wildPitch' | 'passedBall',
  nextCount: typeof emptyCount,
  intent?: NonNullable<ReturnType<typeof chooseSteal>>,
) {
  const { scorecard, active, pitch, event, state, plays, incidents, runnerPlays } = input;
  const { defense } = pitch;
  const follower = doubleStealFollower(
    state,
    intent,
    input.tuning.incidents?.doubleStealAttempt,
    pitch.draw('double-steal-intent'),
  );
  const intents: LooseStealIntent[] = [
    ...(intent ? [intent] : []),
    ...(follower ? [follower] : []),
  ];
  const movement = looseRaces(
    state,
    input.tuning.incidents!,
    pitch,
    intents.map(({ from }) => from),
  );
  const detail: IncidentDetail = {
    sequence: event.sequence,
    afterPlateAppearances: plays.length,
    kind: loose,
    charge: loosePitchCharge(loose, movement.actions, false),
    inning: state.inning,
    batting: state.batting,
    pitcherId: defense.startingPitcher.id,
    catcherId: fielderAt(defense, 'C')?.id,
    actions: movement.actions,
    defense: movement.defense,
  };
  const moved = applyPrePitchIncident(state, detail, active);
  const { credited, steals } = recordLooseIncident(
    scorecard,
    incidents,
    runnerPlays,
    state,
    loose,
    moved,
    intents,
    event.sequence,
    plays.length,
    pitch.homeSteal,
  );
  const ended = endedHalf(state, moved.state);
  if (ended)
    scorecard.finishHalf({
      batting: state.batting,
      inning: state.inning,
      bases: moved.stranded,
    });
  return {
    state: moved.state,
    count: ended ? emptyCount : nextCount,
    event: {
      ...event,
      incident: credited,
      ...(steals[0] && { runnerPlay: steals[0] }),
      ...(steals.length > 1 && { runnerPlays: steals.slice(1) }),
    },
  };
}

type LooseStealIntent = Pick<
  NonNullable<ReturnType<typeof chooseSteal>>,
  'runnerId' | 'from' | 'to'
>;
function recordLooseIncident(
  scorecard: ReturnType<typeof createScorecard>,
  incidents: IncidentDetail[],
  runnerPlays: RunnerPlayEvent[],
  state: GameState,
  kind: 'wildPitch' | 'passedBall',
  moved: ReturnType<typeof applyPrePitchIncident>,
  intents: readonly LooseStealIntent[],
  sequence: number,
  appearances: number,
  homeSteal?: string,
) {
  const home =
    homeSteal && state.bases[2] === homeSteal
      ? [
          {
            runnerId: homeSteal,
            from: 3 as const,
            to: 4 as const,
            startedBeforePitch: true,
            outCause: 'stealAttempt' as const,
          },
        ]
      : [];
  const credits = scoreSimultaneousSteals(
    kind,
    [
      ...intents.map((intent) => ({
        ...intent,
        startedBeforePitch: true,
        outCause: 'loosePitch' as const,
      })),
      ...home,
    ],
    moved.credited.actions,
  );
  const steals: RunnerPlayEvent[] = intents
    .filter((intent) => credits.stolenBases.includes(intent.runnerId))
    .map((intent) => ({
      inning: state.inning,
      batting: state.batting,
      runnerId: intent.runnerId,
      from: intent.from,
      to: intent.to,
      outcome: 'stolenBase',
      thrown: false,
      defense: [],
      afterPlateAppearances: appearances,
      sequence,
    }));
  for (const steal of steals) {
    runnerPlays.push(steal);
    scorecard.recordRunnerPlay(steal, moved.credited.pitcherId);
  }
  const creditedHome =
    homeSteal &&
    (credits.stolenBases.includes(homeSteal) || credits.caughtStealing.includes(homeSteal));
  const credited = {
    ...moved.credited,
    charge: credits.charge,
    ...(creditedHome && { homeStealRunnerId: homeSteal }),
  };
  scorecard.recordIncident(
    steals.reduce(withoutStealAdvance, credited),
    state.bases,
    moved.stranded,
    moved.scoredPlayerIds,
  );
  incidents.push(credited);
  return { credited, steals };
}

function withoutStealAdvance(incident: IncidentDetail, steal: RunnerPlayEvent): IncidentDetail {
  return {
    ...incident,
    actions: incident.actions.flatMap((action) => {
      if (
        action.type !== 'advance' ||
        action.runnerId !== steal.runnerId ||
        action.from !== steal.from
      )
        return [action];
      return action.to > steal.to ? [{ ...action, from: steal.to }] : [];
    }),
  };
}

function settleUncaughtThird(
  input: Pick<
    PitchResolution,
    'scorecard' | 'active' | 'pitch' | 'event' | 'state' | 'pitches' | 'plays' | 'incidents'
  > & {
    failure: 'wildPitch' | 'passedBall';
    tuning: NonNullable<V3Tuning['incidents']>;
  },
) {
  const { scorecard, active, pitch, event, state, pitches, plays, incidents, failure, tuning } =
    input;
  const eligible = uncaughtThirdStrikeEligibility({
    bases: state.bases,
    outs: state.outs as 0 | 1 | 2,
  }).mayAttemptFirst;
  const { advances, safe, timing } = decideUncaughtThird(
    pitch,
    state.bases,
    eligible,
    failure,
    tuning,
  );
  const timed = Boolean(
    pitch.contactTuning.v3.uncaughtThirdRace && pitch.contactTuning.v3.catcherRace,
  );
  const raw = resolveUncaughtThirdStrike(
    { bases: state.bases, outs: state.outs as 0 | 1 | 2 },
    event.batterId,
    safe,
    advances,
  );
  const resolved: ResolvedPlay = {
    outcome: 'strikeout',
    bases: raw.bases,
    outsRecorded: raw.outsRecorded,
    scoredPlayerIds: raw.scoredPlayerIds,
    ...(!raw.batterReached && { retirements: [{ playerId: event.batterId, base: 1 }] }),
  };
  const moved = applyPlay(state, resolved, active);
  const defense: import('#models/game-result').DefensiveTouch[] = safe
    ? timing
      ? [
          { fielder: 'C', at: { kind: 'position' } },
          { fielder: '1B', at: { kind: 'base', base: 1 } },
        ]
      : []
    : eligible
      ? [
          { fielder: 'C', at: { kind: 'position' } },
          { fielder: '1B', at: { kind: 'base', base: 1 }, retires: event.batterId },
        ]
      : [{ fielder: 'C', at: { kind: 'position' }, retires: event.batterId }];
  const charge = safe
    ? failure
    : timed && !eligible
      ? loosePitchCharge(
          failure,
          raw.actions.filter(({ from }) => from !== 0),
          false,
        )
      : undefined;
  const play: PlateAppearanceEvent = {
    ...appearance(event, pitches, state, moved.credited, undefined),
    defense,
    uncaughtThirdStrike: {
      batterReached: safe,
      ...(charge && { charge }),
      ...(pitch.homeSteal &&
        raw.scoredPlayerIds.includes(pitch.homeSteal) && {
          homeStealRunnerId: pitch.homeSteal,
        }),
    },
  };
  plays.push(play);
  scorecard.record(
    play,
    {
      basesBefore: state.bases,
      outsBefore: state.outs,
      basesAfter: moved.credited.bases,
      reconstruct: (bases, outs) => {
        if (failure === 'passedBall' && (safe || (timed && !eligible)))
          return resolvePlay('strikeout', { batterId: event.batterId, bases });
        const cleanEligible = uncaughtThirdStrikeEligibility({
          bases,
          outs: Math.min(outs, 2) as 0 | 1 | 2,
        }).mayAttemptFirst;
        const cleanAdvances = looseAdvances(
          bases,
          tuning,
          pitch.draw,
          timing && safe && cleanEligible ? forcedThirdAdvances(bases) : [],
        );
        const clean = resolveUncaughtThirdStrike(
          { bases, outs: Math.min(outs, 2) as 0 | 1 | 2 },
          event.batterId,
          safe && cleanEligible && (!bases[0] || cleanAdvances.includes(1)),
          cleanAdvances,
        );
        return {
          bases: clean.bases,
          outsRecorded: clean.outsRecorded,
          scoredPlayerIds: clean.scoredPlayerIds,
          outcome: clean.outcome,
        };
      },
    },
    event.pitcherId,
  );
  const detail: IncidentDetail = {
    sequence: event.sequence,
    afterPlateAppearances: plays.length,
    kind: 'uncaughtThirdStrike',
    inning: state.inning,
    batting: state.batting,
    pitcherId: pitch.defense.startingPitcher.id,
    catcherId: fielderAt(pitch.defense, 'C')?.id,
    batterId: event.batterId,
    batterReached: safe,
    ...(timing && { uncaughtThirdTiming: timing }),
    ...(timed && { uncaughtThirdFailure: failure }),
    ...(charge && { charge }),
    actions: safe
      ? [...raw.actions, { type: 'advance', runnerId: event.batterId, from: 0, to: 1 }]
      : raw.actions,
    defense,
  };
  if (charge)
    scorecard.recordIncident(
      { ...detail, actions: [], defense: [] },
      moved.credited.bases,
      moved.credited.bases,
      [],
    );
  incidents.push(detail);
  if (endedHalf(state, moved.state))
    scorecard.finishHalf({
      batting: state.batting,
      inning: state.inning,
      bases: moved.credited.bases,
    });
  return { state: moved.state, count: emptyCount, event: { ...event, play, incident: detail } };
}

function applyLooseMovement(
  state: GameState,
  fixture: ExhibitionFixture,
  kind: 'wildPitch' | 'passedBall',
  sequence: number,
  afterPlateAppearances: number,
  defense: ExhibitionFixture['home'],
  scorecard: ReturnType<typeof createScorecard>,
  incidents: IncidentDetail[],
  movement: ReturnType<typeof resolveLooseRaces>,
  runnerPlays: RunnerPlayEvent[],
  intent?: NonNullable<ReturnType<typeof chooseSteal>>,
  homeSteal?: string,
) {
  const detail: IncidentDetail = {
    sequence,
    afterPlateAppearances,
    kind,
    charge: loosePitchCharge(kind, movement.actions, false),
    inning: state.inning,
    batting: state.batting,
    pitcherId: defense.startingPitcher.id,
    catcherId: fielderAt(defense, 'C')?.id,
    actions: movement.actions,
    defense: movement.defense,
  };
  const moved = applyPrePitchIncident(state, detail, fixture);
  const { credited, steals } = recordLooseIncident(
    scorecard,
    incidents,
    runnerPlays,
    state,
    kind,
    moved,
    intent ? [intent] : [],
    sequence,
    afterPlateAppearances,
    homeSteal,
  );
  if (endedHalf(state, moved.state))
    scorecard.finishHalf({ batting: state.batting, inning: state.inning, bases: moved.stranded });
  return { state: moved.state, detail: credited, steal: steals[0] };
}

function looseRaces(
  state: Pick<GameState, 'bases' | 'outs'>,
  tuning: NonNullable<V3Tuning['incidents']>,
  pitch: Pick<
    ReturnType<typeof playPitch>,
    'draw' | 'defense' | 'quirksEnabled' | 'contactTuning' | 'hitAndRun' | 'homeSteal'
  >,
  forced: readonly (1 | 2 | 3)[] = [],
) {
  const home = pitch.homeSteal && state.bases[2] === pitch.homeSteal;
  const windup = pitch.quirksEnabled
    ? quirkStrength(pitch.defense.startingPitcher, 'longWindup') *
      (pitch.contactTuning.v3.newQuirks?.windupSafe ?? 0)
    : 0;
  return resolveLooseRaces(
    state,
    {
      attempt: tuning.looseAdvance ?? 1,
      extraBase: tuning.looseExtraBase ?? 0,
      thrownOut: (tuning.looseThrownOut ?? 0) * (1 - windup),
    },
    (base, decision) => pitch.draw(`loose-race/${base}/${decision}`)(),
    home ? [...forced, 3] : forced,
    undefined,
    pitch.hitAndRun?.leadMs && state.bases[pitch.hitAndRun.from - 1] === pitch.hitAndRun.runnerId
      ? { from: pitch.hitAndRun.from, ms: pitch.hitAndRun.leadMs }
      : home
        ? { from: 3, ms: pitch.contactTuning.v3.coordinatedTactics?.runnerLeadMs ?? 0 }
        : undefined,
  );
}

function looseAdvances(
  bases: GameState['bases'],
  tuning: NonNullable<V3Tuning['incidents']>,
  draw: (stage: string) => () => number,
  forced: readonly (1 | 2 | 3)[] = [],
) {
  return resolveLooseRaces(
    { bases, outs: 0 },
    { attempt: tuning.looseAdvance ?? 1, extraBase: 0, thrownOut: 0 },
    (base, decision) => draw(`loose-race/${base}/${decision}`)(),
    forced,
  ).actions.flatMap((action) =>
    action.type === 'advance' && action.from > 0 ? [action.from] : [],
  ) as (1 | 2 | 3)[];
}

function forcedThirdAdvances(bases: GameState['bases']): (1 | 2 | 3)[] {
  const forced: (1 | 2 | 3)[] = [];
  if (bases[0]) {
    forced.push(1);
    if (bases[1]) {
      forced.push(2);
      if (bases[2]) forced.push(3);
    }
  }
  return forced;
}

function decideUncaughtThird(
  pitch: ReturnType<typeof playPitch>,
  bases: GameState['bases'],
  eligible: boolean,
  failure: 'wildPitch' | 'passedBall',
  tuning: NonNullable<V3Tuning['incidents']>,
) {
  const { uncaughtThirdRace: race, catcherRace: throwRace } = pitch.contactTuning.v3;
  if (race && throwRace) {
    const catcher = fielderAt(pitch.defense, 'C');
    const result = eligible
      ? uncaughtThirdRace(
          failure,
          catcher,
          fielderAt(pitch.defense, '1B'),
          pitch.batter,
          race,
          throwRace,
          pitch.draw('uncaught-third-timing'),
        )
      : undefined;
    const safe = result?.safe ?? false;
    return {
      safe,
      timing: result?.timing ?? {
        recoveryMs: uncaughtThirdRecovery(
          failure,
          catcher,
          race,
          pitch.draw('uncaught-third-timing'),
        ),
      },
      advances: looseAdvances(bases, tuning, pitch.draw, [
        ...(safe ? forcedThirdAdvances(bases) : []),
        ...committedRunnerBases(pitch, bases),
      ]),
    };
  }
  const advances = looseAdvances(bases, tuning, pitch.draw, committedRunnerBases(pitch, bases));
  const safe =
    eligible &&
    (!bases[0] || advances.includes(1)) &&
    pitch.draw('uncaught-third-race')() < (tuning.uncaughtThirdSafe ?? 0.45);
  return { advances, safe, timing: undefined };
}

function committedRunnerBases(
  pitch: ReturnType<typeof playPitch>,
  bases: GameState['bases'],
): (1 | 2 | 3)[] {
  if (pitch.homeSteal && bases[2] === pitch.homeSteal) return [3];
  return pitch.hitAndRun ? [pitch.hitAndRun.from] : [];
}

function selectedPlay(
  actual: Parameters<typeof resolveV3Play>[0],
  resolved: Parameters<typeof resolveV3Play>[0],
  clean: ResolvedPlay,
  appeal: ReturnType<typeof pitchAppeal>,
  context: Parameters<typeof resolveForceRace>[0]['context'],
  advanceForcedRunners: boolean | undefined,
) {
  if (actual !== resolved) return resolveV3Play(actual, context, false, advanceForcedRunners);
  return appeal?.play ?? clean;
}

function pitchAppeal(
  pitch: PitchResolution['pitch'],
  decision: ReturnType<typeof pitchContactDecision>,
  context: Parameters<typeof resolveForceRace>[0]['context'],
  play: ResolvedPlay,
  otherResolution: boolean,
  changed: boolean,
) {
  if (otherResolution || changed) return;
  return appealMissedBase(
    play,
    decision.contact,
    context,
    pitch.offense,
    pitch.defense,
    pitch.contactTuning.v3,
    pitch.draw,
  );
}

function pitchContactDecision(
  pitch: PitchResolution['pitch'],
  next: PitchResolution['pitch']['next'],
  foulCatch: ReturnType<typeof caughtFoul>,
  context: Parameters<typeof resolveForceRace>[0]['context'],
) {
  if (pitch.event.pitch.catcherInterference === 'swing')
    return { outcome: 'catcherInterference' as const };
  if (foulCatch) return { outcome: 'foulOut' as const, contact: foulCatch };
  const terminal = 'result' in next ? next.result : undefined;
  if (terminal !== 'inPlay') return { outcome: terminal! };
  const { offense, defense, batter, effects, bunt, contactTuning, draw } = pitch;
  const decision = decideContact(
    {
      offense,
      defense,
      batter,
      context,
      effects,
      parkContext: pitch.parkContext,
      runnerLeadMs: pitch.hitAndRun?.leadMs,
      umpireRaces: pitch.umpireRace ? true : undefined,
      umpireBaseRaces: pitch.umpireRace?.policy.baseCalls ? true : undefined,
    },
    bunt,
    contactTuning,
    draw('contact'),
    draw('fielding'),
    draw('tag-up-other'),
    draw('infield-fly'),
    draw('exit-speed'),
    draw('extra-base-race'),
    Boolean(pitch.errorQuirks),
    draw('throw-error'),
    draw('park-ground-fielding'),
    draw('park-triple'),
    { race: draw('lapsing-race'), field: draw('lapsing-field'), throw: draw('lapsing-throw') },
  );
  const blocked = insideParkBlock(
    decision.contact,
    pitch.batter.id,
    pitch.contactTuning.v3.homePlateBlock,
    draw('inside-park-block'),
  );
  const resolved = blocked
    ? { ...decision, outcome: 'triple' as const, contact: blocked }
    : decision;
  const contact =
    resolved.contact && pitch.defense.defensivePlan
      ? { ...resolved.contact, covering: pitch.defense.defensivePlan.coverage }
      : resolved.contact;
  return {
    ...resolved,
    ...(contact && { contact }),
    ...(pitch.buntForHit && { sacrificeBunt: false }),
    ...(pitch.safetySqueeze && decision.outcome === 'groundout' && { sacrificeBunt: true }),
  };
}

function runnerLead(pitch: ReturnType<typeof playPitch>) {
  return pitch.hitAndRun?.leadMs;
}

function forceRaceResolver(
  decision: Parameters<typeof resolveV3Play>[0],
  input: Omit<Parameters<typeof resolveForceRace>[0], 'outcome' | 'contact'>,
  tuning: V3Tuning,
  draw: ReturnType<typeof playPitch>['draw'],
  disabled: boolean,
  runnerLeadMs?: number,
  safetySqueeze = false,
  squeezeLeadMs = 0,
) {
  const ground = decision.advancement?.ground;
  const enabled = !disabled && (ground === 'forceAtSecond' || ground === 'doublePlay');
  return (context: typeof input.context, clean = false) => {
    if (safetySqueeze) {
      if (
        draw('squeeze-home-challenge')() >= (tuning.coordinatedTactics?.squeezeHomeChallenge ?? 0)
      )
        return;
      return resolveSqueezeRace(
        { ...input, context, outcome: decision.outcome, contact: decision.contact },
        tuning.forceRace,
        tuning.coordinatedAir?.tagMs ?? 0,
        tuning.range.ground.firstBaseCarryDistance,
        squeezeLeadMs,
        clean ? undefined : { policy: tuning.homePlateBlock, roll: draw('squeeze-plate-block') },
      );
    }
    if (!disabled && ground === 'forceAtHome' && tuning.homePlateTiming)
      return resolveHomeForceRace(
        { ...input, context, outcome: decision.outcome, contact: decision.contact },
        tuning.forceRace,
        draw('home-force-race'),
        tuning.range.ground.firstBaseCarryDistance,
        clean ? undefined : { policy: tuning.homePlateBlock, roll: draw('force-plate-block') },
      );
    if (!enabled) return;
    const raceInput = {
      ...input,
      batter: decision.contact?.kind === 'groundBall' ? groundRunner(input.batter) : input.batter,
      context,
      outcome: decision.outcome,
      contact: decision.contact,
    };
    const race = resolveForceRace(
      clean ? { ...raceInput, umpireRace: undefined } : raceInput,
      tuning.forceRace,
      draw('force-race'),
      draw('force-relay'),
      tuning.range.ground.firstBaseCarryDistance,
      runnerLeadMs,
    );
    const interference = tuning.runnerInterference;
    return race && interference
      ? runnerInterference(
          race,
          raceInput,
          interference.windowMs,
          interference.chance,
          draw('runner-interference'),
          tuning.range.ground.firstBaseCarryDistance,
        )
      : race;
  };
}

function contactWithForceRace(
  contact: GamePitchEvent['contact'],
  race: ReturnType<typeof resolveForceRace> | ReturnType<typeof resolveHomeForceRace>,
): GamePitchEvent['contact'] {
  if (!contact || !race) return contact;
  return {
    ...contact,
    fielding: {
      ...race.fielding,
      ...(contact.fielding?.fielder === race.fielding.fielder &&
        contact.fielding.opportunity && {
          opportunity: contact.fielding.opportunity,
        }),
      ballArrivalMs: contact.fielding?.ballArrivalMs ?? race.fielding.arrivalMs,
      throwArrivalMs: 'homeMs' in race ? race.homeMs : race.secondMs,
    },
    ...('homeMs' in race
      ? {
          homeRace: { receptionMs: race.homeMs, runnerArrivalMs: race.runnerArrivalMs },
          ...('plateBlock' in race && race.plateBlock && { plateBlock: race.plateBlock }),
        }
      : {
          forceRace: {
            secondMs: race.secondMs,
            runnerSecondMs: race.runnerSecondMs,
            relayReleaseMs: race.relayReleaseMs,
            firstMs: race.firstMs,
            batterFirstMs: race.batterFirstMs,
          },
        }),
  };
}

function tripleDecision<T>(decision: T, triple: boolean) {
  return triple ? { ...decision, advancement: { ground: 'triplePlay' as const } } : decision;
}

function starterLaterMix(
  tuning: V3Tuning,
  opening: ExhibitionFixture | undefined,
  side: BattingSide,
  pitcherId: string,
  completed?: ReadonlyMap<string, number>,
) {
  if (!tuning.arsenalJudgment || !opening || opening[side].startingPitcher.id !== pitcherId)
    return 0;
  const faced = completed?.get(pitcherId);
  return faced === undefined
    ? 0
    : tuning.arsenalJudgment.laterMix * Math.min(1, Math.max(0, (faced - 8) / 9));
}

function executePlannedPitch(input: {
  available: Parameters<typeof selectPitch>[0];
  count: Count;
  batter: PitchDecisionObservation['batter'];
  hand: ReturnType<typeof battingHand>;
  pitcher: ReturnType<typeof pitchContext>['pitcher'];
  tuning: Parameters<typeof selectPitch>[2];
  v3: V3Tuning;
  quirks: ReturnType<typeof pitchQuirkEffects>;
  velocity: number;
  effort?: number;
  scatter: number;
  previousKind?: Pitch['kind'];
  laterMix?: number;
  around?: number;
  draw: (stage: string) => ReturnType<typeof randomFor>;
}) {
  const { available, count, batter, hand, pitcher, tuning, v3, quirks, draw } = input;
  const plan = v3.pitchSelection
    ? selectPlannedPitch(
        available,
        {
          count,
          batter,
          battingHand: hand,
          throwingHand: pitcher.throws,
          previousKind: input.previousKind,
          laterMix: input.laterMix,
          around: input.around,
        },
        tuning,
        v3.pitchSelection,
        draw('pitch-target'),
      )
    : undefined;
  const target = plan?.target ?? selectPitch(available, count, tuning, draw('pitch-target'));
  const executed = executePitch(
    emergencyLob(
      {
        ...target,
        velocity: reducedPitchVelocity(
          target.kind,
          quirks.velocity(target.velocity + input.velocity),
          input.effort,
          v3.arsenalJudgment?.effortMph,
        ),
      },
      pitcher,
      v3.pitchSelection?.emergencyLobMaxMph,
    ),
    hand,
    pitcher.pitchingProfile,
    v3,
    draw('pitch-execution'),
    input.scatter * (v3.pitchSelection?.commandScale ?? 1),
    v3.pitchSelection?.insideMissOddsScale ?? 1,
  );
  const intent =
    plan?.intent ?? (Math.max(Math.abs(target.x), Math.abs(target.y)) <= 1 ? 'zone' : 'chase');
  return { target, executed, intent, quality: plan?.quality };
}

function previousPitchKind(previous: PreviousPitch | undefined, batterId: string) {
  return previous?.batterId === batterId ? previous.pitch.kind : undefined;
}

function pitchContactAdjustment(
  contact: number,
  knuckleball: number,
  quality: number | undefined,
  tuning: V3Tuning,
) {
  return (
    contact + knuckleball - pitchQualityAdjustment(quality, tuning.pitchSelection?.qualityContact)
  );
}

function resolvePitchResponse(input: {
  executed: Pitch;
  count: Count;
  batter: PitchDecisionObservation['batter'];
  matchup: ReturnType<typeof applyPitchMatchup>;
  v3: V3Tuning;
  hand: ReturnType<typeof battingHand>;
  previous?: PreviousPitch;
  bunt: boolean;
  hitAndRun?: boolean;
  buntAdvice?: number;
  random: ReturnType<typeof randomFor>;
  effects: ReturnType<typeof pitchQuirkEffects>['battingEffects'];
}) {
  const { executed, count, batter, matchup, v3, hand, previous, bunt, random, effects } = input;
  const response = v3.pitchSelection
    ? plannedResponse(
        executed,
        batter,
        matchup.batting,
        matchup.contactAdjustment,
        v3.pitchSelection,
        previous?.batterId === batter.id ? previous.pitch : undefined,
      )
    : undefined;
  const batting = response?.batting ?? matchup.batting;
  const reachable = Math.abs(executed.x) <= 1.45 && Math.abs(executed.y) <= 1.45;
  const outcome = respondV3(
    executed,
    count,
    batter,
    response?.contact ?? matchup.contactAdjustment,
    bunt,
    input.hitAndRun && reachable
      ? { ...batting, zoneSwingRate: 1.1, chaseSwingRate: 1.1 }
      : batting,
    v3,
    random,
    effects,
    v3.pitchSelection ? hand : undefined,
    input.buntAdvice,
  );
  return { outcome, power: response?.power ?? 0 };
}

function recordTacticUses(
  features: GameOptions,
  uses: readonly import('#models/discipline').TacticUse[],
  intentionalWalk: boolean,
) {
  if (!intentionalWalk && uses.length) features.onTacticUse?.(uses);
}

function gameDisciplinePitch(
  context: ReturnType<typeof pitchContext>,
  fixture: ExhibitionFixture,
  sequence: number,
  appearance: number,
  side: BattingSide,
  clubs?: ReturnType<typeof createActiveClubs>,
) {
  const manager = clubs?.effectiveTeam(side) ?? fixture[side];
  const present =
    !manager.managerAbsent &&
    Boolean(
      manager.managerQuirks?.some(({ key, strength }) => key === 'signCoordinator' && strength > 0),
    );
  return disciplinePitch(
    context,
    fixture.discipline,
    fixture.seed,
    sequence,
    appearance,
    side,
    present,
  );
}

type PitchDraw = (stage: string) => ReturnType<typeof randomFor>;

function battingAdvice(team: ExhibitionTeam) {
  const coach = team.coaching?.batting;
  if (!coach || coach.id === team.actingCoachId || coach.id === team.manager?.id) return 0;
  return (coach.strength - 0.5) * 2;
}

function squeezeIntent(input: Parameters<typeof prePitchTactics>[0]) {
  const { state, context, count, tuning, draw } = input;
  const policy = tuning.coordinatedTactics;
  if (
    !policy ||
    context.offense.managerAbsent ||
    state.outs >= 2 ||
    count.strikes >= 2 ||
    state.bases[0] ||
    state.bases[1] ||
    !state.bases[2]
  )
    return;
  const other = state.batting === 'away' ? 'home' : 'away';
  if (Math.abs(state.runs[state.batting] - state.runs[other]) > 1) return;
  const chance = policy.safetySqueezeChance * managerBuntAttemptMultiplier(context.offense);
  if (draw('safety-squeeze-intent')() < Math.max(0, Math.min(1, chance))) return 'safety';
  if (
    draw('suicide-squeeze-intent')() <
    (policy.homeSteal?.suicideChance ?? 0) * managerBuntAttemptMultiplier(context.offense)
  )
    return 'suicide';
}

function hitAndRunIntent(
  input: Parameters<typeof prePitchTactics>[0],
  plan: ReturnType<typeof chooseBuntPlan>,
  defense: ExhibitionTeam,
) {
  const { state, context, tuning, draw } = input;
  const policy = tuning.coordinatedTactics;
  const { offense } = context;
  if (
    !policy ||
    offense.managerAbsent ||
    plan !== 'swing' ||
    state.outs >= 2 ||
    !state.bases[0] ||
    state.bases[1] ||
    state.bases[2]
  )
    return;
  const coach = offense.coaching?.batting;
  const advice =
    coach && coach.id !== offense.actingCoachId && coach.id !== offense.manager?.id
      ? coach.strength
      : 0;
  const chance =
    policy.hitAndRunChance * managerStealAttemptMultiplier(offense) * (1 + advice * 0.2);
  if (draw('hit-and-run-intent')() >= Math.max(0, Math.min(1, chance))) return;
  return plannedSteal(
    state,
    offense,
    defense,
    tuning,
    policy.runnerLeadMs,
    Boolean(
      input.fixture.differentiation?.quirks && input.fixture.differentiationPolicy?.newQuirks,
    ),
  );
}

function prePitchTactics(input: {
  fixture: ExhibitionFixture;
  state: GameState;
  count: Count;
  context: ReturnType<typeof pitchContext>;
  tuning: V3Tuning;
  profile: ReturnType<typeof pitcherBattingProfile>;
  hand: ReturnType<typeof battingHand>;
  opposition: ObservedOpposition;
  draw: PitchDraw;
}) {
  const { state, count, context, tuning, profile, draw } = input;
  const { offense, defense, batter } = context;
  const buntScale =
    context.buntScale *
    (1 +
      0.15 *
        battingMatchup(
          input.fixture.oppositionReports?.[state.batting],
          defense.startingPitcher.id,
          offense,
          input.opposition[defense.startingPitcher.id],
        ));
  const squeeze = squeezeIntent(input);
  const safetySqueeze = Boolean(squeeze);
  const sacrifice =
    safetySqueeze ||
    (!offense.managerAbsent &&
      willBunt(
        state,
        count,
        batter.battingProfile?.contact,
        tuning,
        draw('bunt-intent')(),
        (profile?.buntAttemptScale ?? 1) * buntScale * managerBuntAttemptMultiplier(offense),
      ));
  const policy = tuning.buntStrategy;
  const plan = safetySqueeze
    ? 'sacrifice'
    : policy && !offense.managerAbsent
      ? chooseBuntPlan(
          state,
          count,
          batter,
          policy,
          tuning.buntAttempt * buntScale * managerBuntAttemptMultiplier(offense),
          sacrifice,
          draw('bunt-hit-intent')(),
          draw('bunt-show-intent')(),
        )
      : sacrifice
        ? 'sacrifice'
        : 'swing';
  const showLeadMs = plan === 'show' ? draw('bunt-show-time')() * (policy?.showLeadMs ?? 1) : 0;
  const alignment = alignmentForPitch(input, showLeadMs);
  const alignedDefense = alignment ? { ...defense, defensivePlan: alignment } : defense;
  const hitAndRun = hitAndRunIntent(input, plan, alignedDefense);
  const homeSteal =
    squeeze === 'suicide'
      ? (state.bases[2] ?? undefined)
      : plan === 'swing' && !hitAndRun
        ? chooseHomeSteal(state, offense, tuning.coordinatedTactics, draw('home-steal-intent'))
        : undefined;
  return {
    plan,
    showLeadMs,
    sacrifice,
    alignment,
    safetySqueeze,
    hitAndRun,
    suicideSqueeze: squeeze === 'suicide',
    homeSteal,
    defense: alignedDefense,
  };
}

function alignmentForPitch(input: Parameters<typeof prePitchTactics>[0], showLeadMs: number) {
  const { fixture, state, context, tuning, hand } = input;
  if (!tuning.defensiveAlignment) return;
  const { defense, batter } = context;
  const { tendency, runner, run } = alignmentEvidence(input);
  return defensivePlan(
    state,
    defense,
    hand,
    showLeadMs,
    fixture.parkContext,
    tendency,
    runner?.traits?.speed ?? 0,
    defense.startingPitcher.pitchingProfile?.delivery ?? 0,
    batter.traits?.speed ?? 0,
    tuning.buntStrategy?.showReactionMs ?? 1,
    run,
    fixture.rules.defensiveAlignment,
  );
}

function alignmentEvidence(input: Parameters<typeof prePitchTactics>[0]) {
  const { fixture, state, context, hand, opposition } = input;
  const { offense, defense, batter } = context;
  const manager = defense.managerStrategy?.traits ?? defense.manager?.traits;
  const coachAdaptability = oppositionCoach(defense, 'bench').adaptability;
  const tendency = interpretOpposition(
    fixture.oppositionReports?.[state.batting]?.players[batter.id],
    opposition[batter.id],
    hand === 'right',
    coachAdaptability,
    manager?.adaptability ?? 0,
  );
  const runner = offense.lineup.find(({ id }) => id === state.bases[0]);
  const run = runnerTendency(
    fixture.oppositionReports?.[state.batting]?.players[runner?.id ?? ''],
    opposition[runner?.id ?? ''],
    defense,
  );
  return { tendency, runner, run };
}

function responseForAction(action: BuntAction, input: Parameters<typeof resolvePitchResponse>[0]) {
  if (action === 'take')
    return { outcome: takenPitchOutcome(input.executed, input.v3, input.hand), power: 0 };
  return resolvePitchResponse(input);
}

function finishPitchAction(input: {
  plan: ReturnType<typeof prePitchTactics>['plan'];
  sacrifice: boolean;
  policy: V3Tuning['buntStrategy'];
  executed: Pitch;
  count: Count;
  batter: ReturnType<typeof pitchContext>['batter'];
  draw: PitchDraw;
}): BuntAction {
  const { plan, sacrifice, policy, executed, count, batter, draw } = input;
  if (plan === 'show')
    return policy
      ? finishBuntShow(
          executed,
          count,
          batter,
          policy,
          draw('bunt-pullback')(),
          draw('bunt-swing')(),
          sacrifice,
        )
      : 'swing';
  return plan;
}

function interferenceOnSwing(
  outcome: PitchEvent['outcome'],
  chance: number | undefined,
  draw: PitchDraw,
) {
  if (
    !chance ||
    !['swingingStrike', 'foul', 'inPlay'].includes(outcome) ||
    draw('catcher-interference')() >= chance
  )
    return undefined;
  return outcome === 'inPlay' ? ('contact' as const) : ('swing' as const);
}

function pitchEvent(input: {
  sequence: number;
  batting: BattingSide;
  inning: number;
  batterId: string;
  alignment: ReturnType<typeof alignmentForPitch>;
  executed: Pitch;
  response: ReturnType<typeof resolvePitchResponse>;
  count: Count;
  plan: ReturnType<typeof chooseBuntPlan>;
  showLeadMs: number;
  bunt: boolean;
  runnerBreakId?: string;
  tuning: V3Tuning;
  draw: PitchDraw;
}) {
  const {
    sequence,
    batting,
    inning,
    batterId,
    alignment,
    executed,
    response,
    count,
    plan,
    showLeadMs,
    bunt,
    runnerBreakId,
    tuning,
    draw,
  } = input;
  const interference = interferenceOnSwing(
    response.outcome,
    tuning.catcherInterferenceChance,
    draw,
  );
  const outcome = interference
    ? 'inPlay'
    : foulOutcome(response.outcome, bunt, tuning.foulRules, draw('foul-tip'));
  const event: GamePitchEvent = {
    sequence,
    batting,
    inning,
    batterId,
    ...(alignment && { defensivePlan: alignment }),
    pitch: {
      ...executed,
      outcome,
      countBefore: count,
      ...(runnerBreakId && { runnerBreakId }),
      ...(plan === 'show' && { buntShown: true, buntShowLeadMs: showLeadMs }),
      ...(tuning.buntStrategy && bunt && { buntAttempt: true }),
      ...(interference && { catcherInterference: interference }),
    },
  };
  return { event, outcome };
}

function pitchOppositionTuning(
  base: SimulationTuning['pitching'],
  input: {
    enabled: V3Tuning['defensiveAlignment'];
    fixture: ExhibitionFixture;
    batting: BattingSide;
    batterId: string;
    opposition: ObservedOpposition;
    hand: ReturnType<typeof battingHand>;
    defense: ExhibitionTeam;
  },
) {
  const { enabled, fixture, batting, batterId, opposition, hand, defense } = input;
  return enabled
    ? oppositionPitching(
        base,
        fixture.oppositionReports?.[batting]?.players[batterId],
        opposition[batterId],
        hand === 'right',
        defense,
      )
    : base;
}

function preparePitchContext(
  fixture: ExhibitionFixture,
  repertoire: PitchingMatchup[BattingSide],
  tuning: SimulationTuning & { v3: V3Tuning; advanced: NonNullable<SimulationTuning['advanced']> },
  state: GameState,
  sequence: number,
  pitcherBatting: PitcherBattingTuning | undefined,
  clubs: ReturnType<typeof createActiveClubs> | undefined,
  emergency: boolean,
  opening: ExhibitionFixture | undefined,
  shaken: number | undefined,
  appearance: number,
  opposition: ObservedOpposition,
) {
  const { batting } = state;
  const fieldingSide: BattingSide = batting === 'away' ? 'home' : 'away';
  const rawDefense = emergency ? emergencyDefense(fixture[fieldingSide]) : fixture[fieldingSide];
  const originalContext = pitchContext(
    fixture,
    rawDefense,
    state,
    tuning.v3.extendedQuirks,
    opening,
    shaken,
    tuning.catcher,
    Boolean(tuning.v3.arsenalJudgment),
  );
  const { context, uses } = gameDisciplinePitch(
    originalContext,
    fixture,
    sequence,
    appearance,
    batting,
    clubs,
  );
  const { offense, batter } = context;
  const gameEffects = homeParkModifierEffects(
    fixture,
    batting,
    gameModifierEffects(fixture, state, batter.id, context.pitcher.id),
  );
  const pitcher = modifierPitcher(context.pitcher, gameEffects);
  const profile = pitcherBattingProfile(pitcherBatting, batter, emergency, tuning);
  const hand = battingHand(batter, pitcher.throws);
  const matchupBase = matchupEffects(
    batter.battingProfile,
    pitcher.pitchingProfile,
    tuning.ratings,
  );
  const quirks = pitchQuirkEffects(fixture, tuning.v3, pitcher, batter, matchupBase, gameEffects);
  const effects = quirks.effects;
  const pitching = profile
    ? {
        ...tuning.pitching,
        zoneRate: Math.min(1, tuning.pitching.zoneRate + profile.zoneRateBoost),
      }
    : tuning.pitching;
  const available = context.repertoire(clubs?.repertoire(fieldingSide) ?? repertoire, pitching);
  const basePitchTuning = modifierPitching(context.pitching(pitching), gameEffects);
  const pitchTuning = pitchOppositionTuning(basePitchTuning, {
    enabled: tuning.v3.defensiveAlignment,
    fixture,
    batting,
    batterId: batter.id,
    opposition,
    hand,
    defense: context.defense,
  });
  return {
    fieldingSide,
    context,
    uses,
    offense,
    batter,
    gameEffects,
    pitcher,
    profile,
    hand,
    quirks,
    effects,
    available,
    pitchTuning,
  };
}

function adjudicateTakenPitch(
  response: ReturnType<typeof responseForAction>,
  executed: ReturnType<typeof executePlannedPitch>['executed'],
  umpire: import('#models/umpire').FrozenUmpire | undefined,
  policy: SimulationTuning['umpire'],
  defense: ExhibitionTeam,
  side: BattingSide,
  sequence: number,
  draw: (stage: string) => () => number,
) {
  const taken = response.outcome === 'ball' || response.outcome === 'calledStrike';
  const catcher = fielderAt(defense, 'C');
  const receiving =
    (boundedRating(catcher?.fieldingProfile?.handling) + boundedRating(catcher?.traits?.reads)) /
      2 +
    receivingAdvice(executed, umpire, side, policy);
  const call =
    policy && umpire && taken
      ? pitchCall(executed, umpire, policy, sequence, receiving, draw('umpire-pitch'))
      : undefined;
  const race =
    policy && umpire
      ? {
          umpire,
          policy,
          sequence,
          roll: draw('umpire-home'),
          fielderId: catcher?.id,
          ...(policy.baseCalls && {
            baseRoll: draw('umpire-base'),
            firstBasemanId: fielderAt(defense, '1B')?.id,
          }),
        }
      : undefined;
  return { call, response: call ? { ...response, outcome: call.ruling } : response, race };
}

function annotateUmpirePitch(
  event: ReturnType<typeof pitchEvent>['event'],
  outcome: ReturnType<typeof pitchEvent>['outcome'],
  call: import('#models/umpire').UmpireCall | undefined,
) {
  return call && outcome === call.ruling
    ? { ...event, pitch: { ...event.pitch, umpireCall: call } }
    : event;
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
  opening?: ExhibitionFixture,
  shaken?: number,
  previousPitch?: PreviousPitch,
  appearance = 0,
  opposition: ObservedOpposition = {},
  observedUmpire?: import('#models/umpire').FrozenUmpire,
  completedByPitcher?: ReadonlyMap<string, number>,
) {
  const { batting, inning } = state;
  const umpire = observedUmpire ?? fixture.umpire;
  const draw = (stage: string) => randomFor(fixture.seed, `${sequence}/${stage}`);
  const {
    fieldingSide,
    context,
    uses,
    offense,
    batter,
    gameEffects,
    pitcher,
    profile,
    hand,
    quirks,
    effects,
    available,
    pitchTuning,
  } = preparePitchContext(
    fixture,
    repertoire,
    tuning,
    state,
    sequence,
    pitcherBatting,
    clubs,
    emergency,
    opening,
    shaken,
    appearance,
    opposition,
  );
  const {
    plan,
    showLeadMs,
    sacrifice,
    defense,
    alignment,
    hitAndRun,
    safetySqueeze,
    suicideSqueeze,
    homeSteal,
  } = prePitchTactics({
    fixture,
    state,
    count,
    context,
    tuning: tuning.v3,
    profile,
    hand,
    opposition,
    draw,
  });
  const {
    target,
    executed: rawExecuted,
    intent,
    quality,
  } = executePlannedPitch({
    available,
    count,
    batter,
    hand,
    pitcher,
    tuning: pitchTuning,
    v3: tuning.v3,
    quirks,
    velocity: context.velocity,
    effort: clubs?.effort(fieldingSide),
    scatter: clubs?.scatter(fieldingSide) ?? 1,
    previousKind: previousPitchKind(previousPitch, batter.id),
    laterMix: starterLaterMix(tuning.v3, opening, fieldingSide, pitcher.id, completedByPitcher),
    around: pitchAround(state, offense, context.defense, batter, tuning.v3.arsenalJudgment),
    draw,
  });
  const executed = shapeKnuckleball(
    rawExecuted,
    pitcher,
    tuning.v3.knuckleball,
    Boolean(fixture.differentiation?.quirks),
    draw('knuckleball-quality'),
  );
  const knuckleball = knuckleballContact(executed, tuning.v3.knuckleball);
  const action = finishPitchAction({
    plan,
    sacrifice,
    policy: tuning.v3.buntStrategy,
    executed,
    count,
    batter,
    draw,
  });
  const bunt = action === 'sacrifice' || action === 'hit';
  const batterTuning = profile ? { ...tuning.batter, ...profile.batting } : tuning.batter;
  const matchup = applyPitchMatchup(
    executed,
    batter,
    pitcher.throws,
    context.batting(batterTuning),
    pitchContactAdjustment(effects.contactAdjustment, knuckleball.contact, quality, tuning.v3),
    tuning.v3.pitchMatchup,
  );
  const response = responseForAction(action, {
    executed,
    count,
    batter,
    matchup: {
      ...matchup,
      batting: advisedSwing(matchup.batting, executed, umpire, batting, tuning.umpire),
    },
    v3: tuning.v3,
    hand,
    previous: previousPitch,
    bunt,
    hitAndRun: Boolean(hitAndRun),
    buntAdvice: tuning.v3.buntStrategy ? battingAdvice(offense) : 0,
    random: draw('batting'),
    effects: quirks.battingEffects,
  });
  const decision = adjudicateTakenPitch(
    response,
    executed,
    umpire,
    tuning.umpire,
    context.defense,
    fieldingSide,
    sequence,
    draw,
  );
  const { event: rawEvent, outcome } = pitchEvent({
    sequence,
    batting,
    inning,
    batterId: batter.id,
    alignment,
    executed,
    response: decision.response,
    count,
    plan,
    showLeadMs,
    bunt,
    runnerBreakId: hitAndRun?.runnerId,
    tuning: tuning.v3,
    draw,
  });
  const event = annotateUmpirePitch(rawEvent, outcome, decision.call);
  const { power } = response;
  const contactTuning = modifierContact(
    profile ? { ...tuning, fairBall: profile.fairBall } : tuning,
    gameEffects,
  );
  const normalizedMiss =
    tuning.v3.commandMiss > 0
      ? Math.hypot(executed.x - target.x, executed.y - target.y) / tuning.v3.commandMiss
      : 0;
  return {
    event,
    uses,
    umpireRace: decision.race,
    target,
    intent,
    next: advanceCount(count, outcome),
    parkContext: fixture.parkContext,
    offense,
    defense,
    batter,
    hand,
    pitcherRole: (opening?.[fieldingSide].startingPitcher.id === pitcher.id
      ? 'starter'
      : 'relief') as 'starter' | 'relief',
    pitcherHand: pitcher.throws,
    effects: {
      ...effects,
      power: effects.power + power + knuckleball.power,
      groundBall:
        effects.groundBall +
        (tuning.v3.pitchSelection ? (pitchTypes[executed.kind].groundBall ?? 0) : 0),
    },
    bunt,
    hitAndRun,
    safetySqueeze,
    suicideSqueeze,
    homeSteal,
    buntForHit: action === 'hit',
    draw,
    contactTuning,
    errorQuirks: quirks.enabled,
    quirksEnabled: expandedQuirksEnabled(fixture),
    normalizedMiss,
  };
}

function expandedQuirksEnabled(fixture: ExhibitionFixture) {
  return Boolean(fixture.differentiation?.quirks && fixture.differentiationPolicy?.newQuirks);
}

function pitchQuirkEffects(
  fixture: ExhibitionFixture,
  tuning: V3Tuning,
  pitcher: ReturnType<typeof pitchContext>['pitcher'],
  batter: ReturnType<typeof pitchContext>['batter'],
  matchup: ReturnType<typeof matchupEffects>,
  gameEffects: ReturnType<typeof gameModifierEffects>,
) {
  const ext = tuning.extendedQuirks;
  const enabled = Boolean(ext && fixture.differentiation?.quirks);
  const finesse = enabled ? quirkStrength(pitcher, 'finesse') * ext!.finesseWeakContact : 0;
  const flame = Boolean(enabled && quirkStrength(pitcher, 'flamethrower'));
  const flailing =
    enabled &&
    (batter.position === 'P' || batter.trainedPitcher) &&
    quirkStrength(batter, 'helplessFlailing');
  return {
    enabled,
    effects: {
      ...matchup,
      contactAdjustment:
        matchup.contactAdjustment -
        (enabled && tuning.newQuirks && batter.position !== 'P'
          ? quirkStrength(batter, 'goBig') * tuning.newQuirks.goBigContact * 0.4
          : 0),
      power: matchup.power - finesse,
    },
    velocity: (speed: number) => (flame ? Math.min(ext!.velocityCap, speed) : speed),
    battingEffects: flailing
      ? { ...gameEffects, finalContactScale: (gameEffects?.finalContactScale ?? 1) * 0.5 }
      : gameEffects,
  };
}

export function willBunt(
  state: GameState,
  count: Count,
  contact: number | undefined,
  tuning: V3Tuning,
  roll: number,
  attemptScale: number,
) {
  const [first, second, third] = state.bases;
  const strikeScale = count.strikes === 2 ? (tuning.foulRules?.twoStrikeBuntScale ?? 0) : 1;
  if (state.outs === 2 || strikeScale <= 0 || third || (!first && !second)) return false;
  const other = state.batting === 'away' ? 'home' : 'away';
  const close = Math.abs(state.runs[state.batting] - state.runs[other]) <= 1;
  const situation = state.inning >= 7 && close ? 1.7 : close ? 0.54 : 0.12;
  return (
    roll <
    shiftRareOdds(
      Math.min(1, tuning.buntAttempt * situation * attemptScale * strikeScale),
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
  { batting, inning, batterId, strikeoutBatterId }: GamePitchEvent,
  pitches: readonly PitchEvent[],
  state: GameState,
  play: ResolvedPlay,
  contact: GamePitchEvent['contact'],
  firstBaseCarryDistance?: number,
  recordMotion = false,
  park?: import('#models/park').FrozenParkContext,
): PlateAppearanceEvent {
  const { outcome, outsRecorded, scoredPlayerIds, actions, heldRunnerIds } = play;
  const fielding =
    play.liveBallDefense && contact
      ? recordAssignments(
          play.liveBallDefense.map((touch) => {
            if (
              !touch.retires ||
              touch.retires === batterId ||
              play.retirements?.some(({ playerId }) => playerId === touch.retires)
            )
              return touch;
            return { fielder: touch.fielder, at: touch.at };
          }),
          contact,
          undefined,
          firstBaseCarryDistance,
        )
      : advancedFielding(contact, play, batterId, firstBaseCarryDistance);
  const recorded = recordMotion ? recordBallMotion(contact, fielding.defense, park) : contact;
  return {
    batting,
    inning,
    batterId,
    ...(outcome === 'strikeout' && strikeoutBatterId && { strikeoutBatterId }),
    pitches,
    outcome,
    ...(outcome === 'walk' &&
      pitches.some((pitch) => pitch.intentional) && { intentionalWalk: true }),
    outsRecorded,
    scoredPlayerIds,
    ...(recorded && { contact: recorded }),
    runners: runnerMoves(state.bases, batterId, play),
    ...fielding,
    ...(actions && { actions }),
    ...(play.liveBallRulings && { liveBallRulings: play.liveBallRulings }),
    ...(play.umpireCall && { umpireCall: play.umpireCall }),
    ...(play.umpireCalls && { umpireCalls: play.umpireCalls }),
    ...(heldRunnerIds && { heldRunnerIds }),
  };
}

function resolveFoulCatch({ pitch, event, tuning }: PitchResolution) {
  const { defense, draw, contactTuning } = pitch;
  return event.pitch.outcome === 'foul' && pitch.parkContext?.layout
    ? caughtFoulInPark(
        event.pitch.outcome,
        tuning.caughtFoulRate,
        draw('foul-location'),
        draw('caught-foul'),
        pitch.parkContext,
        defense,
        contactTuning.v3.range,
      )
    : caughtFoul(event.pitch.outcome, tuning.caughtFoulRate, draw('caught-foul'));
}
