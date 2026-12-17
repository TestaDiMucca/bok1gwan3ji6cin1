export const tradePolicy = {
  version: 'offseason-trades-v1',
  // Limit how many players each club exposes to the trade search.
  shortlist: 6,
  // Limit pair and package work in one writer turn.
  pairs: 32,
  // Compare each club with this many nearby clubs in the stable window order.
  neighbors: 4,
  // Reconsider each club after this many committed regular-season games.
  inSeasonCheckGames: 10,
  packagesPerPair: 96,
  // Stop trying alternatives after this many failed legal or budget checks.
  settlementAttempts: 4,
  // Require both clubs to gain value after salary and roster costs.
  minimumGain: 1,
  // Increase the value of a player when the receiving club has little coverage.
  needWeight: 0.35,
  // Charge a small value cost for each year of salary and each roster move.
  salaryWeight: 0.08,
  moveCost: 1,
  // Displacing a player costs more when the club loses access to their services.
  designationCost: 3,
  releaseCost: 5,
  // Charge a fraction of projected value when a player loses an active slot.
  displacementValueWeight: 0.1,
} as const;
