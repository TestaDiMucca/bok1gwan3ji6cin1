import { quirkStrength } from '#simulation/differentiation/quirks';
import { baseCall, type UmpireRace } from '#simulation/decisions/umpires/calls';
import { modeledExitSpeed } from '#simulation/decisions/pitch-contact/physics/exit-speed';
import {
  canResolveOtherTagUp,
  chooseOtherTagUp,
  resolveOtherTagUp,
  sacrificeTagOutChance,
  type TagUpAttempt,
} from '#simulation/decisions/runners/tag-up';
import type { Random } from '#helpers/random';
import type { ExhibitionTeam, LineupPlayer } from '#models/exhibition';
import type { BattedBall, PlayAction, PlayOutcome } from '#models/game-result';
import type { SimulationTuning } from '#simulation/models/tuning';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import {
  orderedPlay,
  resolveAdvancedPlay,
  type AdvancedPlayContext,
  type AdvancementPlan,
} from '#simulation/rules/advanced-plays';
import { resolvePlay, type ResolvedPlay } from '#simulation/rules/play-resolution';
import { chooseAdvancement, extraBase } from '#simulation/decisions/advancement';
import { resolveContact } from './contact-geometry.ts';
import { selectFairBall, type FairBallBias } from './fair-ball.ts';
import { retrieveHit } from '#simulation/decisions/defense/fielding';
import { fielderAt } from '#simulation/rules/assignments';
import { resolveRangeFielding } from '#simulation/decisions/defense/range-fielding';
import { boundedRating, shiftProbability, shiftRareOdds } from './ratings.ts';
import { infieldFly } from '#simulation/decisions/air-balls/infield-fly';
import type { FrozenParkContext } from '#models/park';
import { recordInsideParkRunners, settleInsidePark } from '#simulation/rules/inside-park';

interface ContactDecision {
  readonly outcome: PlayOutcome;
  readonly contact?: BattedBall;
  readonly parkGroundError?: BattedBall;
  readonly advancement?: AdvancementPlan;
  readonly tagUp?: 'safe' | 'out';
  readonly tagUpOther?: TagUpAttempt;
  readonly sacrificeBunt?: boolean;
}

interface ContactInputs {
  readonly umpireRaces?: true;
  readonly umpireBaseRaces?: true;
  readonly offense: ExhibitionTeam;
  readonly defense: ExhibitionTeam;
  readonly batter: LineupPlayer;
  readonly context: AdvancedPlayContext;
  readonly effects: FairBallBias;
  readonly parkContext?: FrozenParkContext;
  readonly runnerLeadMs?: number;
}

type V3ContactTuning = SimulationTuning & {
  readonly v3: V3Tuning;
  readonly advanced: NonNullable<SimulationTuning['advanced']>;
};

export function decideContact(
  inputs: ContactInputs,
  bunt: boolean,
  tuning: V3ContactTuning,
  geometry: Random,
  fielding: Random,
  tagUpRandom?: Random,
  infieldFlyRandom?: Random,
  exitRandom?: Random,
  extraRaceRandom?: Random,
  errorQuirks = false,
  throwRandom?: Random,
  parkGroundRandom?: Random,
  parkTripleRandom?: Random,
  lapseDraws?: { readonly race: Random; readonly field: Random; readonly throw: Random },
): ContactDecision {
  if (bunt) return buntContact(inputs, tuning.v3, geometry, fielding);
  const quality = selectFairBall(tuning.fairBall, geometry, inputs.effects);
  const { context, defense, batter } = inputs;
  const physics = samplePhysics(
    batter,
    defense.startingPitcher,
    quality,
    tuning.v3,
    exitRandom,
    extraRaceRandom,
    errorQuirks,
    throwRandom,
    parkGroundRandom,
    parkTripleRandom,
  );
  const range = resolveRangeFielding(
    quality,
    {
      defense,
      batter,
      firstOccupied: context.bases[0] !== null,
      parkContext: inputs.parkContext,
      wallPhysics: tuning.v3.wallPhysics,
      boundary: tuning.v3.boundary,
      fieldingEvidence: tuning.v3.fieldingEvidence,
      umpireRaces: inputs.umpireRaces,
      umpireBaseRaces: inputs.umpireBaseRaces,
      lapsing:
        errorQuirks && tuning.v3.lapsing && lapseDraws
          ? { defense, bases: context.bases, tuning: tuning.v3.lapsing, ...lapseDraws }
          : undefined,
    },
    tuning.contact,
    tuning.v3.range,
    geometry,
    fielding,
    physics,
  );
  const { outcome, contact } =
    range ??
    resolveContact(
      quality,
      tuning.contact,
      geometry,
      physics && {
        speed: physics.exitSpeed,
        reference: physics.tuning.referenceExitSpeed,
        distancePerMph: physics.tuning.distancePerMph,
      },
    );
  const infield = infieldFly(outcome, contact, context, tuning.v3.infieldFly, infieldFlyRandom);
  if (infield) return { outcome: 'infieldFly', contact: infield };
  const tagUp = chooseTagUp(inputs, outcome, contact, tuning.v3, fielding);
  const advancement = chooseV3Advancement(inputs, outcome, contact, tuning, fielding);
  const tagUpOther =
    !tagUp && tuning.v3.additionalTagUps && tagUpRandom
      ? chooseOtherTagUp({ ...inputs, outcome, contact }, tuning.v3.additionalTagUps, tagUpRandom)
      : undefined;
  return {
    outcome,
    contact: recordInsideParkRunners(contact, context, inputs.offense, tuning.v3.range),
    advancement,
    tagUp,
    tagUpOther,
    parkGroundError: range?.parkGroundError,
  };
}

export function applyParkGroundError(
  decision: ContactDecision,
  cleanPlay: ResolvedPlay,
): ContactDecision {
  if (!decision.parkGroundError || cleanPlay.outsRecorded === 0) return decision;
  return { outcome: 'reachedOnError', contact: decision.parkGroundError };
}

export function annotateParkGroundMuff(
  decision: ContactDecision,
  cleanPlay: ResolvedPlay,
  contact?: BattedBall,
): BattedBall | undefined {
  if (!decision.parkGroundError || cleanPlay.outsRecorded !== 0 || !contact?.fielding)
    return contact;
  return { ...contact, fielding: { ...contact.fielding, misplay: 'muff' } };
}

function samplePhysics(
  batter: LineupPlayer,
  pitcher: ExhibitionTeam['startingPitcher'],
  quality: ReturnType<typeof selectFairBall>,
  v3: V3Tuning,
  exitRandom?: Random,
  extraRaceRandom?: Random,
  errorQuirks = false,
  throwRandom?: Random,
  parkGroundRandom?: Random,
  parkTripleRandom?: Random,
) {
  const tuning = v3.contactPhysics;
  if (!tuning || !exitRandom) return undefined;
  const raw = modeledExitSpeed(batter.battingProfile, tuning, exitRandom);
  const finesse = errorQuirks
    ? quirkStrength(pitcher, 'finesse') * (v3.extendedQuirks?.finesseExitSpeed ?? 0)
    : 0;
  const speed = Math.max(tuning.minimumExitSpeed, raw - finesse);
  return {
    tuning,
    errorIncrease: errorQuirks ? v3.extendedQuirks?.errorIncrease : undefined,
    throwErrorChance: errorQuirks ? v3.extendedQuirks?.throwErrorChance : undefined,
    throwRandom,
    parkGroundRandom,
    parkTripleRandom,
    exitSpeed: quality === 'homeRun' ? Math.max(tuning.minimumHomeRunExitSpeed, speed) : speed,
    recheckExtraBase: Boolean(extraRaceRandom && extraRaceRandom() < tuning.extraBaseRaceChance),
  };
}

export function resolveV3Play(
  decision: ContactDecision,
  context: AdvancedPlayContext,
  clean = false,
  advanceForcedRunnersOnGroundout?: boolean,
  umpireRace?: import('#simulation/decisions/umpires/calls').UmpireRace,
): ResolvedPlay {
  const first = firstBaseRuling(decision, context, clean, umpireRace);
  if (first) {
    const play = resolveV3Play(first.decision, context, clean, advanceForcedRunnersOnGroundout);
    return { ...play, umpireCall: first.call };
  }
  const choice = resolveWrongThrow(decision, context);
  if (choice) return choice;
  const boundary = resolveBoundaryContact(decision, context);
  if (boundary) return boundary;
  const ordinary = ordinaryInterferenceOrWall(decision, context, clean);
  if (ordinary) return ordinary;
  const insidePark = resolveInsidePark(decision, context, clean, umpireRace);
  if (insidePark) return insidePark;
  const ordinaryOut = decision.contact?.fielding?.ordinaryOut;
  if (clean && decision.outcome === 'reachedOnError' && ordinaryOut) {
    return resolveAdvancedPlay(
      ordinaryOut,
      context,
      { ground: 'batterAtFirst' },
      advanceForcedRunnersOnGroundout,
    );
  }
  if (needsOrdinaryPopout(decision, context, clean)) {
    return resolveAdvancedPlay('popout', context, { ground: 'batterAtFirst' });
  }
  if (decision.sacrificeBunt && eligibleSacrifice(context)) {
    const play = resolveAdvancedPlay('groundout', context, { ground: 'advance' });
    return { ...play, outcome: 'sacrificeBunt' };
  }
  if (decision.tagUpOther)
    return resolveOptionalTagUp(decision.tagUpOther, decision.outcome, context, clean);
  if (decision.tagUp && context.bases[2] && context.outs < 2) {
    return resolveTagUp(decision.tagUp, decision.outcome, context);
  }
  return resolveAdvancedPlay(
    decision.outcome,
    context,
    decision.advancement ?? {},
    advanceForcedRunnersOnGroundout,
  );
}

function firstBaseTimes(decision: ContactDecision) {
  const contact = decision.contact;
  const timing = contact?.fielding;
  const runnerMs = contact?.firstBaseRace?.runnerMs ?? timing?.physicalRunnerArrivalMs;
  const defenseMs = contact?.firstBaseRace?.defenseMs ?? timing?.throwArrivalMs;
  if (runnerMs !== undefined && defenseMs !== undefined) return { runnerMs, defenseMs };
}

function eligibleFirstBase(decision: ContactDecision) {
  const ground = decision.advancement?.ground;
  return (
    (!ground || ground === 'batterAtFirst') &&
    !decision.sacrificeBunt &&
    ['groundout', 'single'].includes(decision.outcome) &&
    decision.contact?.kind === 'groundBall' &&
    !decision.contact.fielding?.misplay
  );
}

function firstBaseRuling(
  decision: ContactDecision,
  context: AdvancedPlayContext,
  clean: boolean,
  race?: UmpireRace,
) {
  const times = firstBaseTimes(decision);
  if (clean || !race?.policy.baseCalls || !race.baseRoll || !times || !eligibleFirstBase(decision))
    return;
  const { runnerMs, defenseMs } = times;
  if (Math.abs(runnerMs - defenseMs) >= race.policy.homeWindowMs) return;
  const contact = decision.contact;
  if (!contact) return;
  const timing = contact.fielding;
  const call = baseCall(
    1,
    context.batterId,
    runnerMs,
    defenseMs,
    { ...race, roll: race.baseRoll },
    race.firstBasemanId,
  );
  const outcome: 'groundout' | 'single' = call.ruling === 'out' ? 'groundout' : 'single';
  return {
    call,
    decision:
      outcome === decision.outcome
        ? decision
        : {
            ...decision,
            outcome,
            advancement: undefined,
            contact: {
              ...contact,
              ...(outcome === 'groundout' && timing && { fielder: timing.fielder }),
            },
          },
  };
}

function resolveWrongThrow(decision: ContactDecision, context: AdvancedPlayContext) {
  if (decision.outcome !== 'fieldersChoice' || !decision.contact?.fielding?.wrongThrowBase) return;
  // The throw goes to an empty base. The batter and forced runner advance safely.
  return { ...resolvePlay('reachedOnError', context), outcome: 'fieldersChoice' as const };
}

function resolveBoundaryContact(decision: ContactDecision, context: AdvancedPlayContext) {
  const interference = decision.contact?.spectatorInterference;
  if (interference)
    return {
      ...resolvePlay('flyout', context),
      liveBallRulings: [
        {
          kind: 'spectatorInterference' as const,
          atMs: interference.atMs,
          playerId: interference.fielderId,
        },
      ],
    };
  if (decision.contact?.boundary) return resolvePlay('double', context);
}

function ordinaryInterferenceOrWall(
  decision: ContactDecision,
  context: AdvancedPlayContext,
  clean: boolean,
) {
  if (!clean) return;
  if (decision.outcome === 'catcherInterference') return resolvePlay('groundout', context);
  if (decision.contact?.wallError)
    return resolveAdvancedPlay(decision.contact.wallError.ordinaryBases, context, {});
}

function resolveInsidePark(
  decision: ContactDecision,
  context: AdvancedPlayContext,
  clean: boolean,
  umpireRace?: import('#simulation/decisions/umpires/calls').UmpireRace,
) {
  const contact = decision.contact;
  if (!contact) return;
  if (clean && contact.plateBlock && contact.insidePark)
    return settleInsidePark(
      { ...contact, plateBlock: undefined, insidePark: { ...contact.insidePark, result: 'out' } },
      context,
    );
  return settleInsidePark(contact, context, clean ? undefined : umpireRace);
}

function needsOrdinaryPopout(
  decision: ContactDecision,
  context: AdvancedPlayContext,
  clean: boolean,
): boolean {
  return (
    clean &&
    decision.outcome === 'infieldFly' &&
    (context.outs >= 2 || !context.bases[0] || !context.bases[1])
  );
}

function eligibleSacrifice({ bases, outs }: AdvancedPlayContext) {
  return outs < 2 && Boolean(bases[0] || bases[1] || bases[2]);
}

function resolveOptionalTagUp(
  attempt: TagUpAttempt,
  outcome: PlayOutcome,
  context: AdvancedPlayContext,
  clean: boolean,
) {
  if (clean && !canResolveOtherTagUp(attempt, outcome, context))
    return resolveAdvancedPlay(outcome, context, {});
  return resolveOtherTagUp(attempt, outcome, context);
}

function chooseV3Advancement(
  { context, offense, defense, runnerLeadMs }: ContactInputs,
  outcome: PlayOutcome,
  contact: BattedBall,
  tuning: V3ContactTuning,
  random: Random,
): AdvancementPlan {
  if ((outcome !== 'single' && outcome !== 'double') || Math.hypot(contact.x, contact.y) < 0.45) {
    return chooseAdvancement(outcome, context, contact, tuning.advanced, random);
  }
  return chooseOutfieldAdvancement(
    { context, offense, defense, runnerLeadMs },
    outcome,
    contact,
    tuning,
    random,
  );
}

function chooseOutfieldAdvancement(
  { context, offense, defense, runnerLeadMs }: Omit<ContactInputs, 'batter' | 'effects'>,
  outcome: 'single' | 'double',
  contact: BattedBall,
  tuning: V3ContactTuning,
  random: Random,
): AdvancementPlan {
  const { advanced, v3 } = tuning;
  const fielder = contact.fielding?.fielder ?? retrieveHit(contact);
  const arm = boundedRating(fielderAt(defense, fielder)?.fieldingProfile?.arm);
  const boost = context.outs === 2 ? advanced.extraBaseTwoOutBoost : 0;
  const recovery =
    contact.fielding?.possessionMs === undefined
      ? 0
      : boundedRating((contact.fielding.possessionMs - contact.fielding.ballArrivalMs) / 750);

  function attempt(runnerId: string, neutral: number, lead = 0) {
    const runner = offense.lineup.find(({ id }) => id === runnerId);
    const speed = boundedRating(runner?.traits?.speed);
    const risk = boundedRating(runner?.traits?.riskAppetite);
    const go = shiftProbability(
      Math.min(1, neutral + boost + Math.min(0.12, lead / 2500)),
      0.013 * risk + 0.007 * speed,
      v3.maxCommonDelta,
    );
    const out = shiftRareOdds(
      advanced.outfieldAssist,
      0.5 * arm - 0.4 * speed - 0.3 * recovery,
      v3.maxRareOdds,
    );
    return extraBase(go, out, random);
  }

  const [first, second] = context.bases;
  return {
    fromFirst: first
      ? attempt(
          first,
          outcome === 'single' ? advanced.firstToThirdOnSingle : advanced.scoreFromFirstOnDouble,
          runnerLeadMs,
        )
      : undefined,
    fromSecond:
      second && outcome === 'single'
        ? attempt(second, advanced.scoreFromSecondOnSingle)
        : undefined,
  };
}

function chooseTagUp(
  { context, offense, defense }: ContactInputs,
  outcome: PlayOutcome,
  contact: BattedBall,
  tuning: V3Tuning,
  random: Random,
): ContactDecision['tagUp'] {
  const runnerId = context.bases[2];
  const depth = Math.hypot(contact.x, contact.y);
  if (
    (outcome !== 'flyout' && outcome !== 'lineout') ||
    !runnerId ||
    context.outs >= 2 ||
    depth < 0.52
  )
    return undefined;
  const runner = offense.lineup.find(({ id }) => id === runnerId);
  const speed = boundedRating(runner?.traits?.speed);
  const risk = boundedRating(runner?.traits?.riskAppetite);
  const arm = boundedRating(
    contact.fielder ? fielderAt(defense, contact.fielder)?.fieldingProfile?.arm : undefined,
  );
  const go = shiftProbability(
    Math.min(0.96, tuning.sacrificeAttempt + (depth - 0.7)),
    0.014 * risk + 0.008 * speed,
    tuning.maxCommonDelta,
  );
  if (random() >= go) return undefined;
  const out = sacrificeTagOutChance(depth, arm, speed, tuning.maxRareOdds);
  return random() < out ? 'out' : 'safe';
}

function resolveTagUp(
  tagUp: 'safe' | 'out',
  outcome: PlayOutcome,
  { batterId, bases, outs }: AdvancedPlayContext,
): ResolvedPlay {
  const actions: PlayAction[] = [
    { playerId: batterId, type: 'out', base: 1, kind: 'batterBeforeFirst' },
  ];
  const runner = bases[2]!;
  actions.push(
    tagUp === 'safe'
      ? { playerId: runner, type: 'run' }
      : { playerId: runner, type: 'out', base: 4, kind: 'tag' },
  );
  const play = orderedPlay(
    tagUp === 'safe' ? 'sacrificeFly' : outcome,
    [bases[0], bases[1], null],
    actions,
    outs,
  );
  // The catch is already represented at contact. Only a tag at the plate needs a second defensive touch.
  return {
    ...play,
    retirements: play.retirements?.filter(({ playerId }) => playerId !== batterId),
  };
}

function buntContact(
  { batter }: ContactInputs,
  tuning: V3Tuning,
  geometry: Random,
  fielding: Random,
): ContactDecision {
  const x = (geometry() - 0.5) * 0.27;
  const y = Math.max(Math.abs(x), 0.1 + geometry() * 0.18);
  const fielder = x > 0.075 ? '1B' : x < -0.075 ? '3B' : 'P';
  const ball = { x, y, launchAngle: -8, kind: 'groundBall' } as const;
  const speed = boundedRating(batter.traits?.speed);
  if (fielding() < shiftProbability(tuning.buntHit, 0.017 * speed, tuning.maxCommonDelta)) {
    return { outcome: 'single', contact: ball };
  }
  return {
    outcome: 'groundout',
    contact: { ...ball, fielder },
    advancement: { ground: 'batterAtFirst' },
    sacrificeBunt:
      fielding() <
      shiftProbability(
        0.79,
        0.019 * boundedRating(batter.battingProfile?.contact),
        tuning.maxCommonDelta,
      ),
  };
}
