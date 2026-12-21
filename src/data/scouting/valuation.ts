import type { PlayerQuirkKey } from '#models/differentiation';
/** Controls player grades in scouting reports; it does not change game outcomes. */
export const scoutingValuation = {
  version: 'simplified-war-v2',
  // Earlier reports retain the same batting and pitching valuation formulas.
  compatibleBattingPitchingVersions: ['simplified-war-v1'],
  runsPerWin: 10,
  replacementRuns: 20,
  replacementPA: 600,
  replacementIP: 180,
  batting: {
    single: 0.47,
    double: 0.78,
    triple: 1.09,
    homeRun: 1.4,
    walk: 0.33,
    hitByPitch: 0.33,
    out: -0.27,
    stolenBase: 0.2,
    caughtStealing: -0.4,
  },
  pitching: { homeRun: 13, walk: 3, hitByPitch: 3, strikeout: -2 },
  fielding: {
    errorRuns: 0.75,
    priorChances: 100,
    // Begin using OAA after 30 recorded opportunities to limit small-sample effects.
    minimumOaaOpportunities: 30,
    // Converts OAA to runs using matched safe and out plays in the v24 calibration. The pooled estimate is 0.48 runs per out.
    runsPerOut: 0.48,
  },
  minimum: { battingPA: 20, pitchingOuts: 9, fieldingOuts: 54, fieldingChances: 3, peers: 5 },
  gradeBins: [
    { minimum: 90, grade: 'A' },
    { minimum: 70, grade: 'B' },
    { minimum: 30, grade: 'C' },
    { minimum: 10, grade: 'D' },
    { minimum: 0, grade: 'F' },
  ],
  tiePrecision: 1e9,
  potential: { neutral: 50, traitScale: 50, quirkScale: 5, maximumQuirk: 10 },
  quirkWeights: {
    videoRoomHermit: 1,
    lockerRoomCoach: 1,
    leader: 1,
    workhorse: 1,
    patient: 1,
    finesse: 1,
    defensiveSpecialist: 1,
    flamethrower: 1,
    kbSpecialist: 1,
    fullTwp: 1,
    helplessFlailing: -1,
    airMailer: -1,
    shakyHands: -1,
    choker: -1,
  } as Partial<Record<PlayerQuirkKey, number>>,
} as const;
