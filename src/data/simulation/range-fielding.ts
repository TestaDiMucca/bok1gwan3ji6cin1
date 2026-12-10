import type { RangeFieldingTuning } from '#simulation/models/fielding-tuning';

// Controls fielder movement, reactions, handling, and play timing.
export const standardRangeFielding: RangeFieldingTuning = {
  // Sets how player speed changes fielder range.
  speedEffect: 0.04,
  // Sets the impact of reading a ball on reaction time.
  readsEffectMs: 50,
  // Limits common range adjustments.
  commonLimit: 0.02,
  // Limits odds adjustments for rare outcomes.
  rareOddsLimit: 1.25,
  // Sets how handling ability affects fielding results.
  handlingEffect: 0.16,
  // Improves the chance of a rushed play succeeding.
  rushOddsBoost: 0.2,
  // Sets fielder travel speed.
  travelPerSecond: 0.099,
  // Sets the default delay before a fielder reacts.
  reactionMs: 230,
  // Sets timing and outcomes for ground balls.
  ground: {
    // Sets the base time for a ground ball to roll.
    rollBaseMs: 1540,
    // Sets extra roll time per unit of distance.
    rollPerDistanceMs: 1800,
    // Sets variation in ground-ball roll time.
    rollJitterMs: 260,
    // Sets throw travel speed.
    throwPerSecond: 0.415,
    // Sets the time to exchange the ball before a throw.
    exchangeMs: 360,
    // Sets how throw skill changes the outcome.
    throwSkillEffect: 0.04,
    // Sets the runner's time to reach a base.
    runnerMs: 4220,
    // Sets timing variation in close plays.
    raceSpreadMs: 425,
    // Sets extra carry distance for throws to first base.
    firstBaseCarryDistance: 0.16,
    // Sets the chance of a ground-ball misplay.
    misplay: 0.062,
  },
  // Sets timing and outcomes for balls in the air.
  air: {
    // Sets the distance before a fielder must move to reach a ball.
    startDistance: 0.55,
    // Sets the base hang time for a ball.
    hangBaseMs: 1740,
    // Sets extra hang time by launch angle.
    hangPerDegreeMs: 61,
    // Sets variation in hang time.
    hangJitterMs: 380,
    // Sets timing variation in close plays.
    raceSpreadMs: 460,
    // Sets the time needed to pick up the ball.
    pickupMs: 280,
    // Sets the time to exchange the ball before a throw.
    exchangeMs: 290,
    // Sets the chance of an air-ball misplay.
    misplay: 0.017,
  },
  // Sets the usual timing margin between runner and fielder.
  ordinaryMarginMs: 240,
  // Sets the time a fielder has to prepare for a play.
  setupWindowMs: 400,
  // Sets the time needed to recover after a play.
  recoveryMs: 920,
};
