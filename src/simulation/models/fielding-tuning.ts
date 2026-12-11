export interface RangeFieldingTuning {
  readonly errorScale?: number;
  readonly parkFielding?: {
    readonly lumpyGrassMisplayScale: number;
    readonly triplesAlley: {
      readonly minimumDistance: number;
      readonly maximumDirection: number;
      readonly addedTravelMs: number;
      readonly tripleChance: number;
    };
  };
  readonly speedEffect: number;
  readonly readsEffectMs: number;
  readonly commonLimit: number;
  readonly rareOddsLimit: number;
  readonly handlingEffect: number;
  readonly rushOddsBoost: number;
  readonly travelPerSecond: number;
  readonly reactionMs: number;
  readonly ground: {
    readonly rollBaseMs: number;
    readonly rollPerDistanceMs: number;
    readonly rollJitterMs: number;
    readonly throwPerSecond: number;
    readonly exchangeMs: number;
    readonly throwSkillEffect: number;
    readonly runnerMs: number;
    readonly raceSpreadMs: number;
    readonly firstBaseCarryDistance: number;
    readonly misplay: number;
  };
  readonly air: {
    readonly startDistance: number;
    readonly hangBaseMs: number;
    readonly hangPerDegreeMs: number;
    readonly hangJitterMs: number;
    readonly raceSpreadMs: number;
    readonly pickupMs: number;
    readonly exchangeMs: number;
    readonly misplay: number;
  };
  readonly ordinaryMarginMs: number;
  readonly setupWindowMs: number;
  readonly recoveryMs: number;
}

export interface ForceRaceTuning {
  readonly reactionMs: number;
  readonly fieldingSpeed: number;
  readonly speedEffect: number;
  readonly pickupMs: number;
  readonly throwSpeed: number;
  readonly armEffect: number;
  readonly relayExchangeMs: number;
  readonly runnerMs: number;
  readonly raceSpreadMs: number;
}
