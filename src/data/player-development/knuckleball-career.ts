export const knuckleballCareer = {
  // Require 20 innings of recorded pitching before protecting a specialist from retirement.
  minimumOuts: 60,
  // Protect specialists whose earned-run average is at or below this level.
  maximumEra: 4.5,
  // Reduce age retirement risk by this share at full specialist strength.
  retirementReduction: 0.15,
} as const;
