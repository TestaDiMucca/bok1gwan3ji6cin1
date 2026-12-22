import { reducedEffort } from '#simulation/decisions/managers/emergency-judgment';
import { createSharedReserveClaims, type SideReserveClaims } from './shared-reserves.ts';
import { plannedReliever } from '#simulation/decisions/managers/strategy/rotation/start';
import type {
  AvailablePitcher,
  ExhibitionFixture,
  ExhibitionTeam,
  FieldingPosition,
  GamePitcher,
  LineupPlayer,
  Position,
  ThrowingHand,
} from '#models/exhibition';
import type {
  ActiveFielders,
  BattingRole,
  BattingSide,
  Count,
  GameInjury,
  GameEjection,
  GameSubstitution,
  PlateAppearanceEvent,
  RunnerRemoval,
  SubstitutionReason,
} from '#models/game-result';
import { emergencyPitcher } from '#simulation/decisions/managers/emergency-pitcher';
import {
  managerPitchingResearchAdjustment,
  managerBattingResearchAdjustment,
  managerTinkerPinchHitChance,
  managerStaffTuning,
  managerQuirkStrength,
} from '#simulation/decisions/managers/personalities/policy';
import { randomFor } from '#helpers/generation/selection';
import {
  bestBench,
  battingValue,
  chooseRelief,
  defenseValue,
  hookReason,
  runnerValue,
  scoringOpportunity,
  tacticalWindow,
  worthBenchMove,
} from '#simulation/decisions/managers/manager';
import { bestDepthReplacement } from '#simulation/decisions/managers/bench-depth';
import {
  battingMatchupValue,
  benchMoveValue,
  chooseMatchupRelief,
  hasPitchingLeverage,
  shouldConsiderPinchHitter,
  upcomingBatters,
} from '#simulation/decisions/managers/matchup-manager';
import {
  doubleSwitch,
  preferReliefPinchHit,
  reliefPinchHitDoubleSwitch,
} from '#simulation/decisions/managers/non-dh-manager';
import {
  mayReplacePitcher,
  newOuting,
  pitcherExposure,
  effectiveWorkload,
  pitchWorkload,
  recordCommand,
  workloadBudget,
} from '#simulation/decisions/workload';
import type { StaffTuning } from '#simulation/models/manager-policy';
import { quirkStrength } from '#simulation/differentiation/quirks';
import type { createScorecard } from '#simulation/scoring/score-game';
import { canUseEmergencyPitcher, emergencyLineup } from './emergency-lineup.ts';
import type { GameState } from '#simulation/rules/game-flow';
import { replaceInjuredPosition } from './injured-lineup.ts';
import { canCover, withTrainedPositions } from './position-eligibility.ts';
import { battingOrder, battingOrderIds, fieldersFor } from '#simulation/rules/assignments';

type Scorecard = ReturnType<typeof createScorecard>;
export const opposite = (side: BattingSide): BattingSide => (side === 'away' ? 'home' : 'away');
const fieldingSlots: readonly FieldingPosition[] = [
  'C',
  '1B',
  '2B',
  '3B',
  'SS',
  'LF',
  'CF',
  'RF',
  'P',
];

function club(
  team: ExhibitionTeam,
  preserveTraining: boolean,
  staff: StaffTuning,
  claims?: SideReserveClaims,
  seed = 0,
) {
  const managerPresent = !team.managerAbsent;
  const order = [...battingOrderIds(team)];
  const originalPlayers = [...team.lineup, ...(team.available?.bench ?? [])];
  const assignedLineup = battingOrder(team).map(
    (player, slot) => player ?? originalPlayers[slot] ?? originalPlayers[0],
  );
  const fielders = { ...activeFielders(team) };
  const register = (players: readonly LineupPlayer[]) =>
    preserveTraining ? players.map(withTrainedPositions) : [...players];
  return {
    team,
    seed,
    emergencyEffort: 0,
    pitchingWork: new Map<string, number>(),
    fieldingWork: new Map<string, number>(),
    managerPresent,
    baseStaff: staff,
    claims,
    staff: managerPresent
      ? managerStaffTuning(
          staff,
          team.managerQuirks,
          team.managerPersonalityPolicy,
          team.managerStrategy?.policy.game,
          team.managerQuirkTuning?.carefulReliefPriority,
        )
      : staff,
    lineup: register(assignedLineup),
    order,
    fielders,
    runnerRemovals: [] as string[],
    continuousOrder: Boolean(team.assignments?.continuousOrder),
    pitcher: team.startingPitcher as GamePitcher & Partial<AvailablePitcher>,
    outing: newOuting(),
    used: new Set([...Object.values(fielders), team.startingPitcher.id]),
    bench: register(team.available?.bench ?? []),
    relief: team.available?.relief ?? [],
    dhSlot:
      team.assignments?.dh?.slot ?? team.lineup.findIndex(({ position }) => position === 'DH'),
    pitcherSlot:
      team.assignments?.pitcherSlot ?? team.lineup.findIndex(({ position }) => position === 'P'),
    defensiveDebuts: new Map<string, number>(),
    pendingReliefPinchHit: undefined as
      | {
          readonly hitterId: string;
          readonly pitcherSlot: number;
          readonly doubleSwitch?: NonNullable<ReturnType<typeof reliefPinchHitDoubleSwitch>>;
        }
      | undefined,
    pitched: new Set([team.startingPitcher.id]),
    pendingReliever: undefined as AvailablePitcher | undefined,
    pitcherInjured: false,
    entryCount: undefined as Count | undefined,
    positionInjury: undefined as string | undefined,
    ejected: new Set<string>(),
    positionEjections: [] as string[],
    inheritedStrikeout: undefined as { current: string; credited: string } | undefined,
    perfectGameIntact: true,
    defaultStarterId: team.startingPitcher.id,
  };
}

type Club = ReturnType<typeof club>;

/**
 * Determines the decision for using a relief pinch hitter based on the current game state and offensive club.
 * @returns An object indicating whether to skip, consider, or prefer a relief pinch hit.
 */
function reliefPitcherPinchHitDecision(
  offense: Club,
  state: GameState,
  hitterSlot: number,
  deficit: number,
  innings: number,
) {
  const reliefPitcherAtBat =
    hitterSlot === offense.pitcherSlot &&
    !vacancy(offense) &&
    offense.pitcher.id !== offense.team.startingPitcher.id;
  const careful = carefulReliefStrength(offense);
  const preference =
    (Boolean(offense.staff.substitutions?.nonDh?.reliefPinchHitPreference) || careful > 0) &&
    managerQuirkStrength(offense.team.managerQuirks, 'passive') === 0;
  const reliefHitter =
    reliefPitcherAtBat &&
    preferReliefPinchHit(
      offense.pitcher,
      offense.outing,
      { state, innings, deficit, starterId: offense.team.startingPitcher.id },
      offense.staff,
    );

  return {
    skip: preference && !careful && reliefPitcherAtBat && deficit === 0 && state.inning > 8,
    consider:
      reliefHitter ||
      carefulReliefWindow(offense, state, deficit, innings, reliefPitcherAtBat, careful),
    prefer:
      preference && reliefPitcherAtBat && (reliefHitter || careful > 0) && Math.abs(deficit) <= 3,
  };
}

function carefulReliefStrength(offense: Club) {
  return offense.team.managerQuirkTuning?.carefulReliefPriority
    ? managerQuirkStrength(offense.team.managerQuirks, 'careful')
    : 0;
}

function carefulReliefWindow(
  offense: Club,
  state: GameState,
  deficit: number,
  innings: number,
  reliefAtBat: boolean,
  careful: number,
) {
  return Boolean(
    careful &&
    reliefAtBat &&
    Math.abs(deficit) <= 3 &&
    state.inning >= innings - (offense.staff.substitutions?.nonDh?.reliefPinchHitFromEnd ?? 2),
  );
}

function changePitcherForReliefPinchHit(
  side: BattingSide,
  defense: Club,
  arm: AvailablePitcher,
  state: GameState,
  score: Scorecard,
) {
  const pending = defense.pendingReliefPinchHit;
  const plan = pending?.doubleSwitch;
  if (
    !pending ||
    !plan ||
    defense.lineup[pending.pitcherSlot]?.id !== pending.hitterId ||
    defense.lineup[plan.slot]?.id !== plan.outgoingId ||
    defense.lineup[plan.slot]?.position !== plan.position
  )
    return undefined;
  const outgoingPitcherId = defense.pitcher.id;
  const pinchHitter = defense.lineup[pending.pitcherSlot];
  claimEntrants(defense, [arm.id]);
  installPitcher(side, defense, arm, state, score);
  defense.lineup[pending.pitcherSlot] = { ...pinchHitter, position: plan.position };
  defense.pitcherSlot = plan.slot;
  enterBatterPosition(
    side,
    defense,
    pending.pitcherSlot,
    pinchHitter.id,
    plan.position,
    plan.position,
    score,
  );
  const pitcherChange = replaceLineupSlot(
    side,
    defense,
    plan.slot,
    { ...arm, position: 'P' },
    'doubleSwitch',
    score,
  );
  defense.fielders = { ...defense.fielders, [plan.position]: pinchHitter.id };
  return [
    pitcherChange,
    {
      team: side,
      outgoingId: outgoingPitcherId,
      incomingId: pinchHitter.id,
      slot: pending.pitcherSlot,
      position: plan.position,
      reason: 'doubleSwitch' as const,
    },
  ];
}

function teamProjection({
  team,
  lineup,
  order,
  fielders,
  pitcher,
  managerPresent,
  dhSlot,
  pitcherSlot,
}: Club): ExhibitionTeam {
  return {
    ...team,
    managerAbsent: !managerPresent,
    lineup,
    startingPitcher: pitcher,
    assignments: {
      battingOrder: order,
      fielders,
      ...(pitcherSlot >= 0 && { pitcherSlot }),
      ...(dhSlot >= 0 && team.assignments?.dh && { dh: team.assignments.dh }),
      ...(team.assignments?.continuousOrder && { continuousOrder: true }),
    },
  };
}

export function activeFielders(team: ExhibitionTeam): ActiveFielders {
  return fieldersFor(team);
}

function considerContinuousPinchHit(
  fixture: ExhibitionFixture,
  policy: StaffTuning['substitutions'],
  state: GameState,
  side: BattingSide,
  slot: number,
) {
  const scale = policy?.continuousPinchHitScale;
  if (!fixture.rules.continuousBattingOrder || scale === undefined) return true;
  return (
    randomFor(
      fixture.seed,
      `manager/continuous-pinch-hit-v1/${state.inning}/${side}/${slot}/${state.outs}/${state.bases.join(',')}`,
    )() < scale
  );
}

export function createActiveClubs(
  original: ExhibitionFixture,
  tuning: StaffTuning,
  score: Scorecard,
  emergency = false,
) {
  const policy = tuning.substitutions;
  const shared = createSharedReserveClaims(original);
  const clubs = {
    away: club(original.away, Boolean(policy), tuning, shared?.forSide('away'), original.seed),
    home: club(original.home, Boolean(policy), tuning, shared?.forSide('home'), original.seed),
  };
  const innings = original.rules.regulationInnings;
  let half = '';

  function prepareDefense(
    side: BattingSide,
    state: GameState,
    firstPitch: boolean,
    late: boolean,
    lead: number,
    injured: boolean,
    forced: boolean,
  ) {
    const defense = clubs[side];
    const pitching = preparePitcher(
      side,
      defense,
      state,
      late,
      lead,
      injured || defense.pitcherInjured,
      firstPitch,
    );
    if (!pitching) return undefined;
    const changes = pitching;
    const changedFielders = forced || pitching.some(({ reason }) => reason === 'doubleSwitch');
    if (defense.managerPresent && !changedFielders && firstPitch && late && lead > 0 && lead <= 4) {
      const move = defensiveUpgrade(side, defense, defense.staff, score);
      if (move) changes.push(move);
    }
    if (firstPitch) recordDefenders(side, defense, score);
    return changes;
  }

  function preparePitcher(
    side: BattingSide,
    defense: Club,
    state: GameState,
    late: boolean,
    lead: number,
    injured: boolean,
    firstPitch: boolean,
  ) {
    if (defense.emergencyEffort && Math.abs(state.runs.home - state.runs.away) <= 2)
      defense.emergencyEffort = 0;
    const tuning = defense.staff;
    const relief = availableRelief(defense);
    const needsArm = vacancy(defense) || injured;
    const trained = trainedEmergencyArm(defense, emergency, relief.length, injured);
    const leverage = policy
      ? hasPitchingLeverage(state, innings, lead)
      : late && Math.abs(lead) <= 2;
    const protectedTuning = protectStarterTuning(defense, side, state, score, tuning, innings);
    const safetyHook = workloadSafetyHook(
      defense,
      relief.length + Number(Boolean(trained)),
      tuning,
      protectedTuning !== tuning,
    );
    const plannedArm = selectPlannedArm(defense, relief, needsArm || protectedTuning !== tuning);
    const reason = pitchingChangeReason(
      defense,
      injured,
      plannedArm,
      leverage,
      relief.length + Number(Boolean(trained)),
      protectedTuning,
      safetyHook,
    );
    if (holdManagerlessPitcher(defense, firstPitch, needsArm, safetyHook)) return [];
    const arm = selectedPitcherArm(reason, defense, plannedArm, relief, state, lead, tuning);
    if (arm && reason) return replaceSelectedPitcher(side, defense, arm, state, reason, lead);
    if (trained && reason)
      return changeEmergency(side, defense, trained, state, injured, score, reason);
    if (!emergency && reason !== 'ejectedPitcher') return [];
    return prepareEmergency(side, defense, state, lead, injured, needsArm, reason, protectedTuning);
  }

  function selectedPitcherArm(
    reason: SubstitutionReason | undefined,
    defense: Club,
    plannedArm: AvailablePitcher | undefined,
    relief: readonly AvailablePitcher[],
    state: GameState,
    lead: number,
    tuning: StaffTuning,
  ) {
    if (!reason) return undefined;
    return (
      defense.pendingReliever ??
      plannedArm ??
      replacementArm(relief, state, lead, tuning, teamProjection(defense))
    );
  }

  function replaceSelectedPitcher(
    side: BattingSide,
    defense: Club,
    arm: AvailablePitcher,
    state: GameState,
    reason: SubstitutionReason,
    lead: number,
  ) {
    const pinchHitSwitch =
      reason === 'pitcherSlot' && defense.managerPresent
        ? changePitcherForReliefPinchHit(side, defense, arm, state, score)
        : undefined;
    return pinchHitSwitch ?? replacePitcher(side, defense, arm, state, reason, lead);
  }

  function selectPlannedArm(defense: Club, relief: AvailablePitcher[], needsArm: boolean) {
    if (needsArm || !defense.managerPresent) return undefined;
    return plannedReliever(
      defense.team.managerStrategy?.pitchingPlan,
      defense.pitcher.id,
      defense.outing,
      plannedAvailable(defense.team, relief),
    );
  }

  function replacePitcher(
    side: BattingSide,
    defense: Club,
    arm: AvailablePitcher,
    state: GameState,
    reason: SubstitutionReason,
    lead: number,
  ) {
    const plan =
      policy &&
      defense.managerPresent &&
      !defense.continuousOrder &&
      reason !== 'pitcherSlot' &&
      reason !== 'ejectedPitcher' &&
      !vacancy(defense) &&
      !defense.pendingReliever
        ? doubleSwitch(
            {
              lineup: defense.lineup,
              bench: availableBench(defense).filter(({ id }) => id !== arm.id),
              pitcherSlot: defense.pitcherSlot,
              due: state.nextBatter[side],
              lead,
              arm,
              blowoutMargin: original.rules.emergencyPitchingMargin,
            },
            policy,
          )
        : undefined;
    return plan
      ? changePitcherAndFielder(side, defense, arm, state, plan, score)
      : [changePitcher(side, defense, arm, state, reason, score)];
  }

  function replacementArm(
    relief: readonly AvailablePitcher[],
    state: GameState,
    lead: number,
    tuning: StaffTuning,
    team: ExhibitionTeam,
  ) {
    const plan = team.managerAbsent ? undefined : team.managerStrategy?.pitchingPlan;
    const planned = plan?.reliefOrder.flatMap((id) =>
      relief.filter(
        (arm) =>
          arm.id === id && (!arm.rotationProtected || plan.rotationParticipants.includes(id)),
      ),
    )[0];
    if (planned) return planned;
    if (!policy) return chooseRelief(relief, state.inning, innings, lead, tuning);
    const hitters = upcomingBatters(clubs[state.batting].lineup, state.nextBatter[state.batting]);
    return chooseMatchupRelief(relief, { state, innings, lead, hitters }, tuning, policy, (arm) =>
      managerPitchingResearchAdjustment(arm, team),
    );
  }

  function prepareEmergency(
    side: BattingSide,
    defense: Club,
    state: GameState,
    lead: number,
    injured: boolean,
    needsArm: boolean,
    reason?: SubstitutionReason,
    decisionTuning: StaffTuning = defense.staff,
  ) {
    if (
      !defense.continuousOrder &&
      canUseEmergencyPitcher(
        state.inning,
        innings,
        lead,
        injured,
        original.rules.emergencyPitchingMargin,
      )
    ) {
      const voluntary =
        defense.pitcher.trainedPitcher !== false &&
        hookReason(defense.pitcher, defense.outing, false, 1, decisionTuning);
      if (needsArm || voluntary) {
        const plan = emergencyLineupForClub(defense, injured, false, state, lead);
        if (plan)
          return changeEmergency(
            side,
            defense,
            plan,
            state,
            injured,
            score,
            reason === 'ejectedPitcher' ? reason : undefined,
          );
      }
    }
    return needsArm ? undefined : [];
  }

  function prepare(
    state: GameState,
    betweenBatters: boolean,
    injured = false,
    count?: Count,
  ): { state: GameState; changes: GameSubstitution[]; forfeit?: BattingSide } {
    const side = state.batting;
    const defense = opposite(side);
    clubs[defense].entryCount =
      tuning.fatigueConsequences || clubs[defense].ejected.has(clubs[defense].pitcher.id)
        ? count
        : undefined;
    const ejections = prepareEjections(state, side, defense);
    if (ejections.forfeit) return ejections;
    state = ejections.state;
    if (betweenBatters) clubs[side].inheritedStrikeout = undefined;
    else if (count?.strikes === 2) {
      const change = ejections.changes.find(
        (move) =>
          move.team === side &&
          move.slot === state.nextBatter[side] &&
          (move.reason === 'ejectedPositionPlayer' || move.reason === 'ejectedPitcher'),
      );
      if (change) {
        const previous = clubs[side].inheritedStrikeout;
        clubs[side].inheritedStrikeout = {
          current: change.incomingId,
          credited: previous?.current === change.outgoingId ? previous.credited : change.outgoingId,
        };
      }
    }
    if (!betweenBatters) {
      const interrupted = prepareInterruptedAppearance(state, side, defense);
      return { ...interrupted, changes: [...ejections.changes, ...interrupted.changes] };
    }
    const halfId = `${state.inning}/${side}`;
    const firstPitch = half !== halfId;
    half = halfId;
    const deficit = state.runs[defense] - state.runs[side];
    const late = tacticalWindow(state, innings);

    const forced = prepareInjuries(state, side, defense);
    if (forced.forfeit) return { ...forced, changes: [...ejections.changes, ...forced.changes] };
    state = forced.state;
    const pitching = prepareDefense(
      defense,
      state,
      firstPitch,
      late,
      deficit,
      injured,
      [...ejections.changes, ...forced.changes].some(({ team }) => team === defense),
    );
    if (!pitching)
      return { state, changes: [...ejections.changes, ...forced.changes], forfeit: defense };
    const changes = [...ejections.changes, ...forced.changes, ...pitching];
    if ([...ejections.changes, ...forced.changes].some(({ team }) => team === side))
      return { state, changes };
    return prepareOffense(state, changes, late, deficit);
  }

  function prepareInterruptedAppearance(
    state: GameState,
    offense: BattingSide,
    defense: BattingSide,
  ) {
    if (
      !clubs[defense].pitcherInjured ||
      (!tuning.fatigueConsequences && !clubs[defense].ejected.has(clubs[defense].pitcher.id))
    )
      return { state, changes: [] };
    const forced = prepareInjuries(state, offense, defense);
    if (forced.forfeit) return forced;
    const changes = preparePitcher(
      defense,
      clubs[defense],
      forced.state,
      false,
      state.runs[defense] - state.runs[offense],
      true,
      false,
    );
    return changes
      ? { state: forced.state, changes: [...forced.changes, ...changes] }
      : { state: forced.state, changes: forced.changes, forfeit: defense };
  }

  function prepareOffense(
    state: GameState,
    changes: GameSubstitution[],
    late: boolean,
    deficit: number,
  ) {
    const side = state.batting;
    const offense = clubs[side];
    if (!offense.managerPresent) return { state, changes };
    const tuning = offense.staff;
    const opportunity = policy
      ? shouldConsiderPinchHitter(state, deficit, innings)
      : scoringOpportunity(state, deficit);
    const hitterSlot = state.nextBatter[side];
    // Determine if a pinch hitter should be considered for the current at-bat.
    const reliefDecision = reliefPitcherPinchHitDecision(
      offense,
      state,
      hitterSlot,
      deficit,
      innings,
    );

    if (late && opportunity) {
      const running = pinchRun(side, offense, state, deficit, tuning, score);
      if (running) {
        changes.push(running.change);
        state = running.state;
      }
    }

    if (!reliefDecision.skip && ((late && opportunity) || reliefDecision.consider)) {
      const hitter = pinchHit(
        side,
        offense,
        state,
        hitterSlot,
        tuning,
        score,
        original.seed,
        original.rules.designatedHitter,
        emergency,
        clubs[opposite(side)].pitcher.throws,
        reliefDecision.prefer,
        considerContinuousPinchHit(original, policy, state, side, hitterSlot),
      );
      if (hitter) changes.push(hitter);
    }
    return { state, changes };
  }

  function prepareInjuries(state: GameState, offense: BattingSide, defense: BattingSide) {
    const changes: GameSubstitution[] = [];
    for (const side of [offense, defense]) {
      const club = clubs[side];
      const replacement = applyPositionInjury(side, club, state, score);
      if (!replacement) return { state, changes: [], forfeit: side };
      state = replacement.state;
      changes.push(...replacement.changes);
    }
    const hitter = replaceInjuredPitcherOnOffense(offense, clubs[offense], state, score);
    if (!hitter) return { state, changes: [], forfeit: offense };
    return { state: hitter.state, changes: [...changes, ...hitter.changes] };
  }

  function prepareEjections(state: GameState, offense: BattingSide, defense: BattingSide) {
    const changes: GameSubstitution[] = [];
    for (const side of [offense, defense]) {
      const club = clubs[side];
      while (club.positionEjections.length) {
        const playerId = club.positionEjections[0];
        const replacement = applyPositionInjury(side, club, state, score, playerId);
        if (!replacement) return { state, changes, forfeit: side };
        club.positionEjections.shift();
        state = replacement.state;
        changes.push(...replacement.changes);
      }
    }
    const club = clubs[offense];
    if (club.pitcherInjured && club.ejected.has(club.pitcher.id)) {
      const hitter = replaceInjuredPitcherOnOffense(offense, club, state, score);
      if (!hitter) return { state, changes, forfeit: offense };
      return { state: hitter.state, changes: [...changes, ...hitter.changes] };
    }
    return { state, changes };
  }

  function eject({ side, playerId }: GameEjection) {
    const club = clubs[side];
    if (club.ejected.has(playerId)) return;
    club.ejected.add(playerId);
    if (club.pitcher.id === playerId) club.pitcherInjured = true;
    const onBattingCard = club.lineup.some(
      ({ id, position }) => id === playerId && (club.pitcher.id !== id || position !== 'P'),
    );
    const onField = fielderPosition(club, playerId) !== undefined && club.pitcher.id !== playerId;
    if (onBattingCard || onField) club.positionEjections.push(playerId);
    if (club.pendingReliever?.id === playerId) club.pendingReliever = undefined;
  }

  function injure({ side, playerId }: GameInjury) {
    const club = clubs[side];
    if (club.pitcher.id === playerId) club.pitcherInjured = true;
    else club.positionInjury = playerId;
    if (club.pendingReliever?.id === playerId) club.pendingReliever = undefined;
  }

  function settle(
    side: BattingSide,
    miss: number,
    completed: boolean,
    endedHalf: boolean,
    outcome?: PlateAppearanceEvent['outcome'],
    batterReached?: boolean,
    pitchKind?: import('#models/game-result').PitchKind,
    quirksEnabled = false,
  ) {
    const club = clubs[side];
    const { outing, pitcher } = club;
    if (tuning.arsenalJudgment && pitchKind) {
      club.pitchingWork.set(pitcher.id, (club.pitchingWork.get(pitcher.id) ?? 0) + 1);
      for (const [position, id] of Object.entries(club.fielders)) {
        if (position !== 'P' && id) club.fieldingWork.set(id, (club.fieldingWork.get(id) ?? 0) + 1);
      }
    }
    recordCommand(
      outing,
      miss,
      tuning,
      pitchKind && {
        kind: pitchKind,
        specialist: quirksEnabled ? quirkStrength(pitcher, 'kbSpecialist') : 0,
      },
    );
    outing.batters += Number(completed);
    outing.endedHalf = endedHalf;
    if (completed && (!isPerfectGameOut(outcome) || batterReached))
      clubs[side].perfectGameIntact = false;
  }

  function completeHalf(side: BattingSide) {
    clubs[side].outing.endedHalf = true;
  }

  function ejectManager(side: BattingSide) {
    const target = clubs[side];
    if (!target.managerPresent) return false;
    const bench = target.team.coaching?.bench;
    if (bench && !target.team.actingCoachId) {
      target.team = {
        ...target.team,
        actingCoachId: bench.id,
        managerAbsent: false,
        managerStrategy: {
          ...target.team.managerStrategy,
          ...bench.strategy,
          plan: target.team.managerStrategy?.plan ?? bench.strategy.plan,
          pitchingPlan: target.team.managerStrategy?.pitchingPlan,
        },
        managerQuirks: undefined,
        managerQuirkTuning: undefined,
        managerPersonalityPolicy: undefined,
        intentionalWalkCareful: 0,
      };
      target.staff = managerStaffTuning(
        target.baseStaff,
        undefined,
        undefined,
        bench.strategy.policy.game,
      );
      return true;
    }
    target.managerPresent = false;
    target.team = { ...target.team, managerAbsent: true };
    target.staff = target.baseStaff;
    return true;
  }

  return {
    prepare,
    completeHalf,
    takeRunnerRemovals(): RunnerRemoval[] {
      return (['away', 'home'] as const).flatMap((team) =>
        clubs[team].runnerRemovals.splice(0).map((runnerId) => ({ team, runnerId })),
      );
    },
    settle,
    injure,
    eject,
    ejectManager,
    managerPresent(side: BattingSide) {
      return clubs[side].managerPresent;
    },
    effectiveTeam(side: BattingSide) {
      return clubs[side].team;
    },
    strikeoutBatterId(side: BattingSide, batterId: string) {
      const inherited = clubs[side].inheritedStrikeout;
      return inherited?.current === batterId ? inherited.credited : undefined;
    },
    fixture: (): ExhibitionFixture => ({
      ...original,
      away: teamProjection(clubs.away),
      home: teamProjection(clubs.home),
    }),
    scatter(side: BattingSide) {
      const { outing, pitcher } = clubs[side];
      return pitcherExposure(pitcher, effectiveWorkload(outing), tuning).scatter;
    },
    fatigueInjuryChance(
      side: BattingSide,
      kind: import('#models/game-result').PitchKind,
      quirksEnabled: boolean,
    ) {
      const { outing, pitcher } = clubs[side];
      const load = pitchWorkload(tuning, {
        kind,
        specialist: quirksEnabled ? quirkStrength(pitcher, 'kbSpecialist') : 0,
      });
      return pitcherExposure(pitcher, effectiveWorkload(outing) + load, tuning).injuryChance;
    },
    effort: (side: BattingSide) => clubs[side].emergencyEffort,
    repertoire: (side: BattingSide) => clubs[side].pitcher.repertoire,
    pitcherId: (side: BattingSide) => clubs[side].pitcher.id,
  };
}

function vacancy(club: Club) {
  return club.continuousOrder
    ? club.fielders.P !== club.pitcher.id
    : club.pitcherSlot >= 0 && club.lineup[club.pitcherSlot].id !== club.pitcher.id;
}

function plannedAvailable(team: ExhibitionTeam, relief: readonly AvailablePitcher[]) {
  const participants = team.managerAbsent
    ? []
    : (team.managerStrategy?.pitchingPlan?.rotationParticipants ?? []);
  return relief.filter((arm) => !arm.rotationProtected || participants.includes(arm.id));
}

function pitchingChangeReason(
  defense: Club,
  injured: boolean,
  planned: AvailablePitcher | undefined,
  leverage: boolean,
  available: number,
  staff: StaffTuning,
  safetyHook: boolean,
): SubstitutionReason | undefined {
  if (injured) return defense.ejected.has(defense.pitcher.id) ? 'ejectedPitcher' : 'injuredPitcher';
  if (vacancy(defense)) return 'pitcherSlot';
  if (safetyHook) return 'workload';
  if (planned) return 'workload';
  return hookReason(defense.pitcher, defense.outing, leverage, available, staff);
}

function workloadSafetyHook(
  defense: Club,
  available: number,
  tuning: StaffTuning,
  protectedStarterBid: boolean,
): boolean {
  return Boolean(
    protectedStarterBid &&
    available > 0 &&
    mayReplacePitcher(defense.outing) &&
    effectiveWorkload(defense.outing) > workloadBudget(defense.pitcher, tuning),
  );
}

function protectStarterTuning(
  defense: Club,
  side: BattingSide,
  state: GameState,
  score: Scorecard,
  tuning: StaffTuning,
  innings: number,
): StaffTuning {
  const protection = defense.team.managerQuirkTuning?.starterProtection;
  if (
    !defense.managerPresent ||
    !protection ||
    defense.pitcher.id !== defense.defaultStarterId ||
    state.inning < innings - 1 ||
    state.inning > innings ||
    managerQuirkStrength(defense.team.managerQuirks, 'teamFirst') > 0
  )
    return tuning;
  const opponent = score.boxScore()[opposite(side)];
  const shutout = opponent.runs === 0;
  const noHitter = opponent.hits === 0;
  const perfectGame = defense.perfectGameIntact;
  const recordLevel = perfectGame ? 3 : noHitter ? 2 : shutout ? 1 : 0;
  if (!recordLevel) return tuning;
  const base =
    state.inning === innings
      ? protection.finalInningThresholdBonus
      : protection.penultimateInningThresholdBonus;
  if (!Number.isFinite(base) || base <= 0) return tuning;
  return {
    ...tuning,
    manager: {
      ...tuning.manager,
      hookThreshold: tuning.manager.hookThreshold + base * recordLevel,
    },
  };
}

function isPerfectGameOut(outcome: PlateAppearanceEvent['outcome'] | undefined) {
  return (
    outcome === 'strikeout' ||
    outcome === 'groundout' ||
    outcome === 'flyout' ||
    outcome === 'lineout' ||
    outcome === 'foulOut' ||
    outcome === 'infieldFly' ||
    outcome === 'sacrificeFly' ||
    outcome === 'sacrificeBunt' ||
    outcome === 'doublePlay' ||
    outcome === 'triplePlay'
  );
}

function availableRelief(club: Club) {
  const { relief, used, claims, ejected } = club;
  const dh = club.team.assignments?.dh;
  const dhId =
    dh?.coveredPosition === 'P' && dh.slot === club.dhSlot
      ? club.lineup[club.dhSlot]?.id
      : undefined;
  return relief.filter((pitcher) => {
    const activeDh = pitcher.id === dhId;
    const workloadAvailable =
      !activeDh || workloadBudget(pitcher, club.staff) > (pitcher.recentPitches ?? 0);
    return (
      (!used.has(pitcher.id) || activeDh) &&
      workloadAvailable &&
      !ejected.has(pitcher.id) &&
      (!claims || claims.eligible(pitcher.id))
    );
  });
}

function changePitcher(
  side: BattingSide,
  club: Club,
  pitcher: AvailablePitcher,
  state: GameState,
  reason: SubstitutionReason,
  score: Scorecard,
): GameSubstitution {
  claimEntrants(club, [pitcher.id]);
  const outgoingId = club.pitcher.id;
  installPitcher(side, club, pitcher, state, score);
  const slot = club.pitcherSlot;
  if (slot >= 0) {
    const existingSlot = club.continuousOrder ? club.order.indexOf(pitcher.id) : -1;
    if (existingSlot >= 0 && existingSlot !== slot) {
      const outgoingSlot = club.order.indexOf(outgoingId);
      if (outgoingSlot >= 0) club.order[outgoingSlot] = null;
      club.pitcherSlot = existingSlot;
      return { team: side, outgoingId, incomingId: pitcher.id, position: 'P', reason };
    }
    const positionReason = club.lineup[slot].id === pitcher.id ? 'reassignment' : reason;
    return replaceLineupSlot(
      side,
      club,
      slot,
      { ...pitcher, position: 'P' },
      positionReason,
      score,
    );
  }
  const dh = club.team.assignments?.dh;
  if (
    dh?.coveredPosition === 'P' &&
    dh.slot === club.dhSlot &&
    club.lineup[dh.slot]?.id === pitcher.id
  ) {
    club.lineup[dh.slot] = { ...pitcher, position: 'P' };
    club.pitcherSlot = dh.slot;
    enterBatterPosition(side, club, dh.slot, pitcher.id, 'P', 'P', score);
    club.dhSlot = -1;
    return { team: side, outgoingId, incomingId: pitcher.id, position: 'P', reason: 'dhLost' };
  }
  return { team: side, outgoingId, incomingId: pitcher.id, position: 'P', reason };
}

function changePitcherAndFielder(
  side: BattingSide,
  club: Club,
  pitcher: AvailablePitcher,
  state: GameState,
  plan: { slot: number; player: LineupPlayer },
  score: Scorecard,
): GameSubstitution[] {
  claimEntrants(club, [pitcher.id, plan.player.id]);
  const previousSlot = club.pitcherSlot;
  const position = club.lineup[plan.slot].position;
  installPitcher(side, club, pitcher, state, score);
  club.pitcherSlot = plan.slot;
  const pitcherChange = replaceLineupSlot(
    side,
    club,
    plan.slot,
    { ...pitcher, position: 'P' },
    'doubleSwitch',
    score,
  );
  const fielderChange = replaceLineupSlot(
    side,
    club,
    previousSlot,
    { ...plan.player, position },
    'doubleSwitch',
    score,
  );
  return [pitcherChange, fielderChange];
}

function replaceLineupSlot(
  side: BattingSide,
  club: Club,
  slot: number,
  player: LineupPlayer,
  reason: SubstitutionReason,
  score: Scorecard,
) {
  const outgoingId = club.lineup[slot].id;
  club.lineup[slot] = player;
  club.order[slot] = player.id;
  replaceFielder(club, outgoingId, player.id, player.position);
  club.used.add(player.id);
  enterBatterPosition(side, club, slot, player.id, player.position, player.position, score);
  return { team: side, outgoingId, incomingId: player.id, slot, position: player.position, reason };
}

function installPitcher(
  side: BattingSide,
  club: Club,
  pitcher: AvailablePitcher,
  state: GameState,
  score: Scorecard,
) {
  club.pitcher = pitcher;
  club.emergencyEffort = 0;
  club.fielders = { ...club.fielders, P: pitcher.id };
  club.pitcherInjured = false;
  club.pendingReliever = undefined;
  club.pendingReliefPinchHit = undefined;
  club.outing = newOuting();
  club.used.add(pitcher.id);
  club.pitched.add(pitcher.id);
  score.enterPitcher(side, pitcher.id, { ...state, count: club.entryCount });
}

function changeEmergency(
  side: BattingSide,
  club: Club,
  plan: NonNullable<ReturnType<typeof emergencyLineup>>,
  state: GameState,
  injured: boolean,
  score: Scorecard,
  intendedReason?: SubstitutionReason,
): GameSubstitution[] {
  const dh = club.team.assignments?.dh;
  if (dh?.slot === club.dhSlot && dh.coveredPosition !== 'P' && club.pitcherSlot >= 0) {
    return changeGeneralDhEmergency(side, club, plan, state, injured, score, intendedReason);
  }
  claimEntrants(club, [...plan.lineup.map(({ id }) => id), plan.pitcher.id]);
  const oldLineup = club.lineup;
  const oldPitcher = club.pitcher.id;
  const pitcher = emergencyPitcher(plan.pitcher, {
    individualArsenal: Boolean(club.staff.arsenalJudgment),
    positionPlayerGroundBallTendency: club.staff.emergencyPositionPlayerGroundBallTendency,
  });
  club.lineup = plan.lineup;
  club.order = plan.lineup.map(({ id }) => id);
  club.pitcherSlot = plan.pitcherSlot;
  club.dhSlot = plan.lineup.findIndex(({ position }) => position === 'DH');
  club.fielders = fieldersFromLineup(plan.lineup, plan.pitcherSlot, pitcher.id);
  club.pitcher = pitcher;
  startEmergencyEffort(club, plan.pitcher, state);
  club.pitcherInjured = false;
  club.pendingReliever = undefined;
  club.pendingReliefPinchHit = undefined;
  club.outing = newOuting();
  club.used.add(pitcher.id);
  club.pitched.add(pitcher.id);
  score.enterPitcher(side, pitcher.id, { ...state, count: club.entryCount });

  const reason = intendedReason ?? (injured ? 'injuredPitcher' : 'emergencyPitcher');
  const changes: GameSubstitution[] = [];
  if (plan.pitcherSlot < 0)
    changes.push({
      team: side,
      outgoingId: oldPitcher,
      incomingId: pitcher.id,
      position: 'P',
      reason,
    });
  for (const [slot, player] of plan.lineup.entries()) {
    const previous = oldLineup[slot];
    if (previous.id === player.id && previous.position === player.position) continue;
    club.used.add(player.id);
    enterBatterPosition(side, club, slot, player.id, player.position, player.position, score);
    const note =
      player.position === 'P' ? reason : previous.position === 'DH' ? 'dhLost' : 'reassignment';
    changes.push({
      team: side,
      outgoingId: previous.id,
      incomingId: player.id,
      slot,
      position: player.position,
      reason: note,
    });
  }
  return changes;
}

function startEmergencyEffort(club: Club, player: LineupPlayer, state: GameState) {
  club.emergencyEffort =
    club.staff.arsenalJudgment && player.twoWay?.role !== 'pitcher'
      ? reducedEffort(
          state,
          club.team,
          player.id,
          club.seed,
          club.pitchingWork.get(player.id) ?? 0,
          club.fieldingWork.get(player.id) ?? 0,
        )
      : 0;
}

function changeGeneralDhEmergency(
  side: BattingSide,
  club: Club,
  plan: NonNullable<ReturnType<typeof emergencyLineup>>,
  state: GameState,
  injured: boolean,
  score: Scorecard,
  intendedReason?: SubstitutionReason,
) {
  const pitcher = emergencyPitcher(plan.pitcher, {
    individualArsenal: Boolean(club.staff.arsenalJudgment),
    positionPlayerGroundBallTendency: club.staff.emergencyPositionPlayerGroundBallTendency,
  });
  const reason = intendedReason ?? (injured ? 'injuredPitcher' : 'emergencyPitcher');
  const oldPitcherSlot = club.pitcherSlot;
  if (plan.pitcherSlot === oldPitcherSlot) {
    const change = changePitcher(side, club, pitcher, state, reason, score);
    startEmergencyEffort(club, plan.pitcher, state);
    return [change];
  }

  const position = fielderPosition(club, plan.pitcher.id);
  const replacement = plan.lineup[oldPitcherSlot];
  const replacementPlayer = replacement && playerForClub(club, replacement.id);
  if (
    !position ||
    position === 'P' ||
    !replacementPlayer ||
    replacementPlayer.id === plan.pitcher.id
  )
    throw new Error('A general-DH emergency pitcher needs a fielding replacement.');

  const outgoingPitcherId = club.pitcher.id;
  claimEntrants(club, [plan.pitcher.id, replacementPlayer.id]);
  installPitcher(side, club, pitcher, state, score);
  startEmergencyEffort(club, plan.pitcher, state);
  club.pitcherSlot = plan.pitcherSlot;
  const battingChange = replaceLineupSlot(
    side,
    club,
    oldPitcherSlot,
    {
      ...replacementPlayer,
      position,
      unfamiliarPosition: canCover(replacementPlayer, position) ? undefined : true,
    },
    reason,
    score,
  );
  const fielderChange = replaceLineupSlot(
    side,
    club,
    plan.pitcherSlot,
    { ...pitcher, position: 'P' },
    'reassignment',
    score,
  );
  club.fielders = { ...club.fielders, [position]: replacementPlayer.id, P: pitcher.id };
  return [
    {
      team: side,
      outgoingId: outgoingPitcherId,
      incomingId: pitcher.id,
      position: 'P' as const,
      reason,
    },
    battingChange,
    fielderChange,
  ];
}

function availableBench({ bench, used, claims, ejected }: Club) {
  return bench.filter(
    ({ id }) => !used.has(id) && !ejected.has(id) && (!claims || claims.eligible(id)),
  );
}

function availableSlotBench(club: Club) {
  return availableBench(club).filter(({ id }) => !club.continuousOrder || !club.order.includes(id));
}

function availableSlotRelief(club: Club) {
  return availableRelief(club).filter(
    ({ id }) => !club.continuousOrder || !club.order.includes(id),
  );
}

function pitcherAsReserve(pitcher: AvailablePitcher): LineupPlayer {
  return { ...pitcher, position: 'DH', trainedPitcher: pitcher.trainedPitcher ?? true };
}

function playerForClub(club: Club, id: string): LineupPlayer | undefined {
  if (club.pitcher.id === id) return { ...club.pitcher, position: 'P' };
  return [...club.lineup, ...club.bench, ...club.relief.map(pitcherAsReserve)].find(
    (player) => player.id === id,
  );
}

function alignedFielders(club: Club) {
  const lineup = fieldingSlots.map((position) => {
    const id = club.fielders[position];
    const player = id ? playerForClub(club, id) : undefined;
    return player ? { ...player, position } : undefined;
  });
  return lineup.every(Boolean) ? (lineup as LineupPlayer[]) : undefined;
}

function fieldersFromLineup(
  lineup: readonly LineupPlayer[],
  pitcherSlot: number,
  pitcherId: string,
) {
  const fielders = {
    ...Object.fromEntries(
      lineup.flatMap((player, slot) =>
        slot !== pitcherSlot && player.position !== 'DH' && player.position !== 'P'
          ? [[player.position, player.id]]
          : [],
      ),
    ),
    P: pitcherId,
  };
  return fielders;
}

function assignFieldingPlan(
  side: BattingSide,
  club: Club,
  lineup: readonly LineupPlayer[],
  pitcherSlot: number,
  score: Scorecard,
) {
  club.fielders = fieldersFromLineup(lineup, pitcherSlot, lineup[pitcherSlot].id);
  for (const [fieldSlot, player] of lineup.entries()) {
    if (fieldSlot === pitcherSlot) continue;
    const battingSlot = club.order.indexOf(player.id);
    if (battingSlot < 0) continue;
    club.lineup[battingSlot] = { ...club.lineup[battingSlot], position: player.position };
    enterBatterPosition(
      side,
      club,
      battingSlot,
      player.id,
      player.position,
      player.position,
      score,
    );
  }
}

function applyPositionInjury(
  side: BattingSide,
  club: Club,
  state: GameState,
  score: Scorecard,
  playerId = club.positionInjury,
): { state: GameState; changes: GameSubstitution[] } | undefined {
  if (playerId === undefined) return { state, changes: [] };
  if (club.continuousOrder) return applyContinuousInjury(side, club, state, score, playerId);

  const currentPosition = fielderPosition(club, playerId);
  const dh = club.team.assignments?.dh;
  if (dh && club.dhSlot >= 0) {
    if (club.lineup[club.dhSlot]?.id === playerId)
      return applyGeneralDhHitterInjury(side, club, state, score, playerId);
    if (currentPosition && currentPosition !== 'P')
      return applyGeneralDhFielderInjury(side, club, state, score, playerId, currentPosition);
  }

  const slot = playerId === undefined ? -1 : club.lineup.findIndex(({ id }) => id === playerId);
  if (slot < 0) return { state, changes: [] };
  const bench = availableBench(club);
  const relief = availableRelief(club);
  const reserves = bench.length > 0 ? bench : relief.map(pitcherAsReserve);
  const plan = replaceInjuredPosition(
    club.lineup,
    slot,
    club.pitcherSlot,
    reserves,
    club.pitcherInjured ? undefined : club.pitcher,
  );
  if (!plan) return undefined;

  const outgoing = club.lineup[slot].id;
  const running = side === state.batting && state.bases.includes(outgoing);
  const changes = recordInjuryLineup(side, club, plan.lineup, slot, running, score);
  club.pitcherSlot = plan.pitcherSlot;
  club.fielders = fieldersFromLineup(plan.lineup, plan.pitcherSlot, club.pitcher.id);
  retainSoleReliever(club, outgoing, plan, slot, bench, relief);
  if (club.positionInjury === playerId) club.positionInjury = undefined;
  return {
    state: running ? replaceRunner(side, state, outgoing, plan.lineup[slot].id, score) : state,
    changes,
  };
}

function applyGeneralDhHitterInjury(
  side: BattingSide,
  club: Club,
  state: GameState,
  score: Scorecard,
  playerId: string,
): { state: GameState; changes: GameSubstitution[] } | undefined {
  const slot = club.dhSlot;
  const reserve = availableBench(club).sort(
    (left, right) => battingValue(right) - battingValue(left),
  )[0];
  if (!reserve) return undefined;
  const running = side === state.batting && state.bases.includes(playerId);
  club.used.add(playerId);
  const change = replaceLineupSlot(
    side,
    club,
    slot,
    { ...reserve, position: 'DH' },
    club.ejected.has(playerId) ? 'ejectedPositionPlayer' : 'injuredPositionPlayer',
    score,
  );
  if (running) score.enterBatter(side, reserve.id, slot, 'PR');
  return {
    state: running ? replaceRunner(side, state, playerId, reserve.id, score) : state,
    changes: [{ ...change, ...(running && { position: 'PR' as const }) }],
  };
}

function applyContinuousInjury(
  side: BattingSide,
  club: Club,
  state: GameState,
  score: Scorecard,
  playerId: string,
): { state: GameState; changes: GameSubstitution[] } | undefined {
  const battingSlot = club.order.indexOf(playerId);
  if (battingSlot < 0) return { state, changes: [] };
  const outgoing = club.lineup[battingSlot];
  const currentPosition = fielderPosition(club, playerId);
  const outsideOrder = [
    ...availableSlotBench(club),
    ...availableSlotRelief(club).map(pitcherAsReserve),
  ];
  if (!currentPosition || currentPosition === 'P')
    return replaceContinuousBatter(
      side,
      club,
      state,
      score,
      playerId,
      battingSlot,
      outgoing,
      outsideOrder[0],
    );

  const current = alignedFielders(club);
  if (!current) return undefined;
  const fieldingSlot = fieldingSlots.indexOf(currentPosition);
  const plan = continuousFielderPlan(current, fieldingSlot, outsideOrder, club);
  if (!plan) return undefined;
  return applyInjuredFieldingReplacement(
    side,
    club,
    state,
    score,
    playerId,
    battingSlot,
    plan,
    fieldingSlot,
  );
}

function replaceContinuousBatter(
  side: BattingSide,
  club: Club,
  state: GameState,
  score: Scorecard,
  playerId: string,
  slot: number,
  outgoing: LineupPlayer,
  reserve?: LineupPlayer,
): { state: GameState; changes: GameSubstitution[] } {
  const running = side === state.batting && state.bases.includes(playerId);
  if (reserve) {
    claimEntrants(club, [reserve.id]);
    club.lineup[slot] = { ...reserve, position: outgoing.position };
    club.used.add(reserve.id);
  }
  club.order[slot] = reserve?.id ?? null;
  club.used.add(playerId);
  if (club.positionInjury === playerId) club.positionInjury = undefined;
  if (reserve)
    enterBatterPosition(
      side,
      club,
      slot,
      reserve.id,
      running ? 'PR' : 'PH',
      outgoing.position,
      score,
    );
  const next = !running
    ? state
    : reserve
      ? replaceRunner(side, state, playerId, reserve.id, score)
      : removeRunner(side, state, playerId, score, club);
  return {
    state: next,
    changes: reserve
      ? [
          {
            team: side,
            outgoingId: playerId,
            incomingId: reserve.id,
            slot,
            position: (running ? 'PR' : 'PH') as GameSubstitution['position'],
            reason: club.ejected.has(playerId) ? 'ejectedPositionPlayer' : 'injuredPositionPlayer',
          },
        ]
      : [],
  };
}

function continuousFielderPlan(
  current: readonly LineupPlayer[],
  fieldingSlot: number,
  outsideOrder: readonly LineupPlayer[],
  club: Club,
) {
  const outsidePlan = replaceInjuredPosition(current, fieldingSlot, 8, outsideOrder);
  if (outsidePlan) return outsidePlan;
  const inOrder = availableBench(club).filter(({ id }) => club.order.includes(id));
  return replaceInjuredPosition(current, fieldingSlot, 8, inOrder);
}

function applyInjuredFieldingReplacement(
  side: BattingSide,
  club: Club,
  state: GameState,
  score: Scorecard,
  playerId: string,
  battingSlot: number,
  plan: NonNullable<ReturnType<typeof replaceInjuredPosition>>,
  fieldingSlot: number,
  dhLost = false,
  coveredPlayerId?: string,
): { state: GameState; changes: GameSubstitution[] } {
  const incoming = plan.lineup[fieldingSlot];
  const inheritsSlot = battingSlot >= 0 && !club.order.includes(incoming.id);
  const running = side === state.batting && state.bases.includes(playerId);
  if (inheritsSlot) {
    claimEntrants(club, [incoming.id]);
    club.order[battingSlot] = incoming.id;
    club.lineup[battingSlot] = { ...incoming };
    enterBatterPosition(
      side,
      club,
      battingSlot,
      incoming.id,
      running ? 'PR' : 'PH',
      incoming.position,
      score,
    );
  } else if (battingSlot >= 0) club.order[battingSlot] = null;
  club.used.add(playerId);
  if (dhLost && coveredPlayerId) club.used.add(coveredPlayerId);
  club.used.add(incoming.id);
  assignFieldingPlan(side, club, plan.lineup, plan.pitcherSlot, score);
  if (dhLost) club.dhSlot = -1;
  if (club.positionInjury === playerId) club.positionInjury = undefined;
  const next = runnerAfterInjuredFieldingReplacement(
    side,
    club,
    state,
    score,
    playerId,
    incoming.id,
    running,
    inheritsSlot,
  );
  return {
    state: next,
    changes: [
      {
        team: side,
        outgoingId: playerId,
        incomingId: incoming.id,
        ...((inheritsSlot || dhLost) && {
          slot: dhLost ? club.team.assignments?.dh?.slot : battingSlot,
        }),
        position: running && inheritsSlot ? 'PR' : incoming.position,
        reason: dhLost
          ? ('dhLost' as const)
          : club.ejected.has(playerId)
            ? ('ejectedPositionPlayer' as const)
            : ('injuredPositionPlayer' as const),
      },
    ],
  };
}

function runnerAfterInjuredFieldingReplacement(
  side: BattingSide,
  club: Club,
  state: GameState,
  score: Scorecard,
  outgoingId: string,
  incomingId: string,
  running: boolean,
  inheritsSlot: boolean,
) {
  if (!running) return state;
  if (inheritsSlot) return replaceRunner(side, state, outgoingId, incomingId, score);
  return removeRunner(side, state, outgoingId, score, club);
}

function applyGeneralDhFielderInjury(
  side: BattingSide,
  club: Club,
  state: GameState,
  score: Scorecard,
  playerId: string,
  position: FieldingPosition,
): { state: GameState; changes: GameSubstitution[] } | undefined {
  if (position === 'P') return undefined;
  const current = alignedFielders(club);
  const fieldingSlot = fieldingSlots.indexOf(position);
  if (!current || fieldingSlot < 0) return undefined;
  const dhSlot = club.dhSlot;
  const dhBatter = club.lineup[dhSlot];
  const dhAssignment = club.team.assignments?.dh;
  const candidates = [
    ...availableBench(club),
    ...(position === dhAssignment?.coveredPosition && dhBatter && !club.used.has(dhBatter.id)
      ? [dhBatter]
      : []),
  ];
  const plan = candidates.length
    ? replaceInjuredPosition(current, fieldingSlot, 8, candidates)
    : undefined;
  if (!plan) return undefined;
  const dhTookField = plan.lineup.some(({ id }) => id === dhBatter?.id);
  return applyInjuredFieldingReplacement(
    side,
    club,
    state,
    score,
    playerId,
    club.order.indexOf(playerId),
    plan,
    fieldingSlot,
    dhTookField,
    dhAssignment?.coveredPlayerId,
  );
}

function fielderPosition(club: Club, playerId: string): FieldingPosition | undefined {
  return Object.entries(club.fielders).find(([, id]) => id === playerId)?.[0] as
    FieldingPosition | undefined;
}

function removeRunner(
  side: BattingSide,
  state: GameState,
  playerId: string,
  score: Scorecard,
  club: Club,
) {
  const bases: [string | null, string | null, string | null] = [...state.bases];
  for (const index of [0, 1, 2] as const) if (bases[index] === playerId) bases[index] = null;
  score.removeRunner(side, playerId);
  club.runnerRemovals.push(playerId);
  return { ...state, bases };
}

function retainSoleReliever(
  club: Club,
  outgoing: string,
  plan: NonNullable<ReturnType<typeof replaceInjuredPosition>>,
  slot: number,
  bench: LineupPlayer[],
  relief: AvailablePitcher[],
) {
  if (
    club.pitcherInjured &&
    club.ejected.has(outgoing) &&
    outgoing === club.pitcher.id &&
    plan.pitcherSlot < 0 &&
    bench.length === 0 &&
    relief.length === 1 &&
    plan.lineup[slot].id === relief[0].id
  ) {
    club.pitcherSlot = slot;
    club.pendingReliever = relief[0];
  }
}

function recordInjuryLineup(
  side: BattingSide,
  club: Club,
  lineup: LineupPlayer[],
  injured: number,
  running: boolean,
  score: Scorecard,
) {
  claimEntrants(
    club,
    lineup.map(({ id }) => id),
  );
  const changes: GameSubstitution[] = [];
  for (const [slot, player] of lineup.entries()) {
    const previous = club.lineup[slot];
    if (previous.id === player.id && previous.position === player.position) continue;
    const position = slot === injured && running ? 'PR' : player.position;
    const reason = injuryChangeReason(
      slot === injured,
      previous.position,
      club.ejected.has(previous.id),
    );
    if (position === 'PR') club.defensiveDebuts.set(player.id, slot);
    club.used.add(player.id);
    enterBatterPosition(side, club, slot, player.id, position, player.position, score);
    changes.push({
      team: side,
      outgoingId: previous.id,
      incomingId: player.id,
      slot,
      position,
      reason,
    });
  }
  club.lineup = lineup;
  club.order = lineup.map(({ id }) => id);
  return changes;
}

function injuryChangeReason(
  replaced: boolean,
  outgoingPosition: LineupPlayer['position'],
  ejected: boolean,
): SubstitutionReason {
  if (replaced) return ejected ? 'ejectedPositionPlayer' : 'injuredPositionPlayer';
  return outgoingPosition === 'DH' ? 'dhLost' : 'reassignment';
}

function replaceInjuredPitcherOnOffense(
  side: BattingSide,
  club: Club,
  state: GameState,
  score: Scorecard,
) {
  if (!club.pitcherInjured || (!club.continuousOrder && (club.pitcherSlot < 0 || vacancy(club))))
    return { state, changes: [] };
  const outgoing = club.pitcher.id;
  const slot = club.continuousOrder ? club.order.indexOf(outgoing) : club.pitcherSlot;
  if (slot < 0) return { state, changes: [] };
  const bench = availableSlotBench(club);
  const reliever = availableSlotRelief(club)[0];
  const substitute = reliever ? pitcherAsReserve(reliever) : bench[0];
  const running = state.bases.includes(outgoing);
  if (!substitute) {
    if (!club.continuousOrder) return undefined;
    club.order[slot] = null;
    return {
      state: running ? removeRunner(side, state, outgoing, score, club) : state,
      changes: [],
    };
  }
  claimEntrants(club, [substitute.id]);
  club.pendingReliever = reliever;
  const change = changeBatter(
    side,
    club,
    slot,
    substitute,
    running ? 'PR' : 'PH',
    club.ejected.has(outgoing) ? 'ejectedPitcher' : 'injuredPitcher',
    score,
  );
  return {
    state: running ? replaceRunner(side, state, outgoing, substitute.id, score) : state,
    changes: [change],
  };
}

function changeBatter(
  side: BattingSide,
  club: Club,
  slot: number,
  player: LineupPlayer,
  role: BattingRole,
  reason: SubstitutionReason,
  score: Scorecard,
): GameSubstitution {
  claimEntrants(club, [player.id]);
  const outgoing = club.lineup[slot];
  const position: Position =
    slot === club.pitcherSlot || outgoing.position === 'P' ? 'DH' : outgoing.position;
  club.lineup[slot] = { ...player, position };
  club.order[slot] = player.id;
  replaceFielder(club, outgoing.id, player.id, position);
  if (slot === club.pitcherSlot && club.pendingReliever?.id !== player.id)
    club.pendingReliever = undefined;
  club.used.add(player.id);
  enterBatterPosition(side, club, slot, player.id, role, position, score);
  if ((role === 'PH' || role === 'PR') && slot !== club.pitcherSlot)
    club.defensiveDebuts.set(player.id, slot);
  return {
    team: side,
    outgoingId: outgoing.id,
    incomingId: player.id,
    position: role,
    slot,
    reason,
  };
}

function enterBatterPosition(
  side: BattingSide,
  club: Club,
  slot: number,
  playerId: string,
  role: BattingRole,
  position: Position | 'P',
  score: Scorecard,
) {
  const isDesignatedHitter = slot === club.dhSlot && position === 'DH';
  if (slot === club.dhSlot && position !== 'DH') club.dhSlot = -1;
  score.enterBatter(side, playerId, slot, role === 'DH' && !isDesignatedHitter ? 'PH' : role);
  if (isDesignatedHitter) score.enterBatter(side, playerId, slot, 'DH');
}

function replaceFielder(
  club: Club,
  outgoingId: string,
  incomingId: string,
  incomingPosition: Position | 'P',
) {
  const current = Object.entries(club.fielders).find(([, id]) => id === outgoingId)?.[0];
  if (current === 'P') return;
  const next = { ...club.fielders };
  if (current) delete next[current as keyof typeof next];
  if (incomingPosition !== 'DH' && incomingPosition !== 'P') next[incomingPosition] = incomingId;
  club.fielders = next;
}

function recordDefenders(side: BattingSide, club: Club, score: Scorecard) {
  for (const [id] of club.defensiveDebuts) {
    const position = Object.entries(club.fielders).find(([, fielder]) => fielder === id)?.[0];
    const slot = club.order.indexOf(id);
    if (position && slot >= 0) score.enterBatter(side, id, slot, position as Position | 'P');
  }
  club.defensiveDebuts.clear();
}

function replacement(
  club: Club,
  bench: readonly LineupPlayer[],
  slot: number,
  value: (player: LineupPlayer) => number,
  tuning: StaffTuning,
) {
  if (tuning.substitutions)
    return bestDepthReplacement({ lineup: club.lineup, bench }, slot, value, tuning.substitutions);
  const outgoing = club.lineup[slot];
  const player = bestBench(bench, outgoing.position === 'P' ? 'DH' : outgoing.position, value);
  return player && { player, gain: value(player) - value(outgoing) };
}

function pinchHit(
  side: BattingSide,
  club: Club,
  state: GameState,
  slot: number,
  tuning: StaffTuning,
  score: Scorecard,
  seed: number,
  designatedHitter: boolean,
  emergency: boolean,
  opponent: ThrowingHand,
  preferReliefPitcher: boolean,
  considerRegular: boolean,
) {
  const batter = club.lineup[slot];
  const relief = slot === club.pitcherSlot ? availableSlotRelief(club) : [];
  if (slot === club.pitcherSlot && !vacancy(club) && relief.length === 0) return undefined;
  const bench = availableSlotBench(club).filter(
    ({ id }) => slot !== club.pitcherSlot || relief.some((arm) => arm.id !== id),
  );
  const regular =
    considerRegular &&
    regularPinchHit(
      side,
      club,
      state,
      slot,
      tuning,
      score,
      seed,
      designatedHitter,
      opponent,
      batter,
      bench,
      preferReliefPitcher,
    );
  if (regular) return regular;
  return emergencyPinchHit(
    side,
    club,
    slot,
    score,
    emergency,
    batter,
    relief,
    preferReliefPitcher && bench.length === 0,
  );
}

function regularPinchHit(
  side: BattingSide,
  club: Club,
  state: GameState,
  slot: number,
  tuning: StaffTuning,
  score: Scorecard,
  seed: number,
  designatedHitter: boolean,
  opponent: ThrowingHand,
  batter: LineupPlayer,
  bench: readonly LineupPlayer[],
  preferReliefPitcher: boolean,
) {
  const policy = tuning.substitutions;
  const value = policy
    ? benchMoveValue(
        (player) =>
          battingMatchupValue(player, opponent, policy) +
          managerBattingResearchAdjustment(player, club.team),
        batter,
        policy.offensiveDefenseCost,
      )
    : battingValue;
  const candidate = replacement(club, bench, slot, value, tuning);
  const worthwhile =
    candidate &&
    candidate.gain > 0 &&
    (preferReliefPitcher ||
      adaptiveReliefPinchHit({
        club,
        state,
        side,
        slot,
        seed,
        candidate: candidate.player,
        policy,
      }) ||
      worthBenchMove(
        candidate.gain,
        tuning.manager.pinchHitThreshold,
        bench.length,
        tuning.manager,
      ));
  if (candidate && worthwhile)
    return changeReliefPitcherBatter(
      side,
      club,
      state,
      slot,
      candidate.player,
      score,
      preferReliefPitcher,
      tuning.substitutions,
    );
  if (
    candidate &&
    candidate.gain > 0 &&
    tinkerExtraPinchHit({
      team: club.team,
      benchSize: bench.length,
      designatedHitter,
      batter,
      candidate,
      opponent,
      policy,
      seed,
      inning: state.inning,
      side,
      slot,
    })
  )
    return changeReliefPitcherBatter(
      side,
      club,
      state,
      slot,
      candidate.player,
      score,
      preferReliefPitcher,
      tuning.substitutions,
    );
  return undefined;
}

function changeReliefPitcherBatter(
  side: BattingSide,
  club: Club,
  state: GameState,
  slot: number,
  hitter: LineupPlayer,
  score: Scorecard,
  preferReliefPitcher: boolean,
  policy: StaffTuning['substitutions'],
) {
  const change = changeBatter(side, club, slot, hitter, 'PH', 'pinchHit', score);
  if (
    !policy ||
    slot !== club.pitcherSlot ||
    (!preferReliefPitcher && policy.nonDh?.reliefPinchHitAdaptability !== true)
  )
    return change;
  const candidatePlan = reliefPinchHitDoubleSwitch(
    club.lineup,
    slot,
    state.nextBatter[side],
    hitter,
    policy,
  );
  const plan = candidatePlan;
  if (plan) club.lineup[slot] = { ...club.lineup[slot], position: plan.position };

  club.pendingReliefPinchHit = {
    hitterId: hitter.id,
    pitcherSlot: slot,
    ...(plan && { doubleSwitch: plan }),
  };

  return change;
}

function adaptiveReliefPinchHit({
  club,
  state,
  side,
  slot,
  seed,
  candidate,
  policy,
}: {
  readonly club: Club;
  readonly state: GameState;
  readonly side: BattingSide;
  readonly slot: number;
  readonly seed: number;
  readonly candidate: LineupPlayer;
  readonly policy: StaffTuning['substitutions'];
}) {
  if (
    slot !== club.pitcherSlot ||
    policy?.nonDh?.reliefPinchHitAdaptability !== true ||
    !policy ||
    !club.team.managerStrategy
  )
    return false;
  const plan = reliefPinchHitDoubleSwitch(
    club.lineup,
    slot,
    state.nextBatter[side],
    candidate,
    policy,
  );
  if (!plan) return false;

  /**
   * Calculates the probability of executing a relief-pitcher pinch-hit double switch based on manager adaptability.
   */
  const chance = (1 + club.team.managerStrategy.traits.adaptability) / 2;

  return (
    randomFor(
      seed,
      `manager/relief-pinch-hit-action-v1/${state.inning}/${side}/${club.pitcher.id}/${candidate.id}/${plan.slot}/${plan.outgoingId}`,
    )() < chance
  );
}

function emergencyPinchHit(
  side: BattingSide,
  club: Club,
  slot: number,
  score: Scorecard,
  emergency: boolean,
  batter: LineupPlayer,
  relief: readonly AvailablePitcher[],
  preferExperiencedPitcher: boolean,
) {
  if (
    (!emergency && !preferExperiencedPitcher) ||
    batter.position !== 'P' ||
    slot !== club.pitcherSlot
  )
    return undefined;
  const experienced = bestPitcherHitter(relief, batter.pitcherBattingFamiliarity ?? 0.35);
  if (!experienced) return undefined;
  claimEntrants(club, [experienced.id]);
  club.pendingReliever = experienced;
  return changeBatter(
    side,
    club,
    slot,
    { ...experienced, position: 'P', trainedPitcher: true },
    'PH',
    'pinchHit',
    score,
  );
}

function tinkerExtraPinchHit({
  team,
  benchSize,
  designatedHitter,
  batter,
  candidate,
  opponent,
  policy,
  seed,
  inning,
  side,
  slot,
}: {
  team: ExhibitionTeam;
  benchSize: number;
  designatedHitter: boolean;
  batter: LineupPlayer;
  candidate: { player: LineupPlayer; gain: number };
  opponent: ThrowingHand;
  policy: NonNullable<StaffTuning['substitutions']> | undefined;
  seed: number;
  inning: number;
  side: BattingSide;
  slot: number;
}) {
  const chance = managerTinkerPinchHitChance(team, benchSize, designatedHitter);
  if (
    chance === undefined ||
    !policy ||
    battingMatchupValue(candidate.player, opponent, policy) <=
      battingMatchupValue(batter, opponent, policy)
  )
    return false;
  return (
    randomFor(
      seed,
      `manager/tinker-pinch-hit-v1/${inning}/${side}/${slot}/${batter.id}/${candidate.player.id}`,
    )() < chance
  );
}

function bestPitcherHitter(relief: readonly AvailablePitcher[], familiarity: number) {
  const rating = (player: AvailablePitcher) => player.pitcherBattingFamiliarity ?? 0.35;
  return relief
    .filter((player) => rating(player) >= familiarity + 0.2)
    .sort((a, b) => rating(b) - rating(a))[0];
}

function pinchRun(
  side: BattingSide,
  club: Club,
  state: GameState,
  deficit: number,
  tuning: StaffTuning,
  score: Scorecard,
) {
  const scoringOrder = state.bases.filter((id): id is string => id !== null).reverse();
  const runnerId = scoringOrder[Math.max(0, deficit - 1)];
  const slot = club.lineup.findIndex(({ id }) => id === runnerId);
  const runner = club.lineup[slot];
  if (!runner) return undefined;
  const policy = tuning.substitutions;
  const relief = slot === club.pitcherSlot ? availableSlotRelief(club) : [];
  if (slot === club.pitcherSlot && (!policy || !relief.length)) return undefined;
  const bench = availableSlotBench(club).filter(
    ({ id }) => slot !== club.pitcherSlot || relief.some((arm) => arm.id !== id),
  );
  const value = policy
    ? benchMoveValue(runnerValue, runner, policy.offensiveDefenseCost)
    : runnerValue;
  const candidate = replacement(club, bench, slot, value, tuning);
  if (
    !candidate ||
    !worthBenchMove(candidate.gain, tuning.manager.pinchRunThreshold, bench.length, tuning.manager)
  )
    return undefined;
  const change = changeBatter(side, club, slot, candidate.player, 'PR', 'pinchRun', score);
  return { state: replaceRunner(side, state, runner.id, candidate.player.id, score), change };
}

function replaceRunner(
  side: BattingSide,
  state: GameState,
  outgoing: string,
  incoming: string,
  score: Scorecard,
): GameState {
  const bases: [string | null, string | null, string | null] = [...state.bases];
  for (const index of [0, 1, 2] as const) if (bases[index] === outgoing) bases[index] = incoming;
  score.replaceRunner(side, outgoing, incoming);
  return { ...state, bases };
}

function defensiveUpgrade(side: BattingSide, club: Club, tuning: StaffTuning, score: Scorecard) {
  if (club.continuousOrder) return continuousDefensiveUpgrade(side, club, tuning, score);
  const bench = availableBench(club);
  const policy = tuning.substitutions;
  const options = club.lineup.flatMap((player, slot) => {
    const { position } = player;
    if (position === 'P' || position === 'DH') return [];
    const value = policy
      ? (candidate: LineupPlayer) =>
          defenseValue(candidate) -
          Math.max(0, battingValue(player) - battingValue(candidate)) * policy.defensiveBattingCost
      : defenseValue;
    const substitute = replacement(club, bench, slot, value, tuning);
    return substitute ? [{ slot, position, ...substitute }] : [];
  });
  const best = options.sort((a, b) => b.gain - a.gain)[0];
  if (
    !best ||
    !worthBenchMove(best.gain, tuning.manager.defenseThreshold, bench.length, tuning.manager)
  )
    return undefined;
  return changeBatter(side, club, best.slot, best.player, best.position, 'defense', score);
}

function continuousDefensiveUpgrade(
  side: BattingSide,
  club: Club,
  tuning: StaffTuning,
  score: Scorecard,
) {
  const bench = availableBench(club);
  const policy = tuning.substitutions;
  const options = Object.entries(club.fielders).flatMap(([rawPosition, id]) => {
    const position = rawPosition as FieldingPosition;
    if (position === 'P' || !id) return [];
    const incumbent = playerForClub(club, id);
    if (!incumbent) return [];
    const candidates = bench
      .filter((player) => canCover(player, position))
      .map((player) => ({
        player,
        position,
        gain:
          defenseValue(player) -
          defenseValue(incumbent) -
          (policy
            ? Math.max(0, battingValue(incumbent) - battingValue(player)) *
              policy.defensiveBattingCost
            : 0),
        outgoingId: id,
      }));
    return candidates;
  });
  const best = options.sort((left, right) => right.gain - left.gain)[0];
  if (
    !best ||
    !worthBenchMove(best.gain, tuning.manager.defenseThreshold, bench.length, tuning.manager)
  )
    return undefined;
  claimEntrants(club, [best.player.id]);
  club.fielders = { ...club.fielders, [best.position]: best.player.id };
  club.used.add(best.player.id);
  const battingSlot = club.order.indexOf(best.player.id);
  const outgoingSlot = club.order.indexOf(best.outgoingId);
  if (outgoingSlot >= 0) score.enterBatter(side, best.outgoingId, outgoingSlot, 'DH');
  if (battingSlot >= 0) {
    club.lineup[battingSlot] = { ...club.lineup[battingSlot], position: best.position };
    score.enterBatter(side, best.player.id, battingSlot, best.position);
  }
  return {
    team: side,
    outgoingId: best.outgoingId,
    incomingId: best.player.id,
    position: best.position,
    reason: 'defense' as const,
  };
}

/** Same-side ownership permits role changes, but a removed person cannot re-enter. */
function claimEntrants(club: Club, ids: readonly string[]) {
  if (!club.claims) return;
  const active = new Set(club.lineup.map(({ id }) => id));
  if (!vacancy(club)) active.add(club.pitcher.id);
  if (ids.some((id) => club.used.has(id) && !active.has(id)))
    throw new Error('A removed shared-pool player cannot re-enter.');
  club.claims.commit(ids);
}

function holdManagerlessPitcher(
  club: Club,
  firstPitch: boolean,
  needsArm: boolean,
  safetyHook: boolean,
): boolean {
  return Boolean(!safetyHook && !club.managerPresent && !firstPitch && !needsArm);
}

function trainedEmergencyArm(club: Club, enabled: boolean, reliefCount: number, injured: boolean) {
  return enabled && !club.continuousOrder && reliefCount === 0
    ? emergencyLineupForClub(club, injured, true)
    : undefined;
}

function emergencyLineupForClub(
  club: Club,
  injured: boolean,
  trainedOnly = false,
  state?: GameState,
  lead = 0,
) {
  const dh = club.lineup[club.dhSlot];
  const generalDh =
    club.team.assignments?.dh?.slot === club.dhSlot ? club.team.assignments.dh : undefined;
  const dhCanPitch =
    generalDh?.coveredPosition === 'P' &&
    dh &&
    availableRelief(club).some(({ id }) => id === dh.id);
  const lineup =
    generalDh && dh && !dhCanPitch
      ? club.lineup.map((player, slot) =>
          slot === club.dhSlot ? { ...player, trainedPitcher: true } : player,
        )
      : club.lineup;
  const judgment =
    club.staff.arsenalJudgment && state
      ? { team: club.team, close: Math.abs(lead) <= 3, seed: club.seed }
      : undefined;
  return emergencyLineup(
    { ...club, lineup, bench: availableBench(club), injured, judgment },
    trainedOnly,
  );
}
