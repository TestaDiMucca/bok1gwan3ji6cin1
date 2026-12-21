// These chances apply to a full-strength Lapsing player.
export const lapsingTuning = {
  // Require a routine opportunity before charging a lapse as an error.
  ordinaryOutThreshold: 0.75,
  // An otherwise caught or fielded ball can become a fielding error.
  field: 0.008,
  // A defender can throw to the wrong base on a ground ball.
  throw: 0.003,
  // A runner can lose an otherwise safe pickoff race by failing to return.
  pickoffReturn: 0.025,
} as const;
