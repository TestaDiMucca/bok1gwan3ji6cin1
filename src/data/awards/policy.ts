export const awardPolicy = {
  version: 'season-awards-v1',
  // Each new award season refreshes this many rostered innings.
  innings: 9,
  // Each active season raises the player's asking-price reference by this share.
  salaryShare: 0.03,
  // Limit combined seasons so repeated awards cannot dominate the market.
  salaryCap: 0.06,
  // Each active season adds this amount to the club's candidate desirability.
  desirability: 0.03,
  // Limit combined seasons in the same units as candidate desirability.
  desirabilityCap: 0.06,
} as const;
