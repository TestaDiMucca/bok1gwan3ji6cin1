import type { PlayerQuirkKey } from '#models/differentiation';

export const quirkCountWeights = [
  { count: 0, weight: 2 },
  { count: 1, weight: 5.5 },
  { count: 2, weight: 3.5 },
  { count: 3, weight: 2 },
  { count: 4, weight: 0.7 },
] as const;

/** Relative weights among eligible quirks; zero disables a quirk. */
export const playerQuirkTuning = {
  // Sets the relative chance of generating each count from zero to four.
  countWeights: quirkCountWeights,
  // Sets the relative chance of selecting each quirk; bench multipliers affect Super Utility.
  weights: {
    homesick: 5,
    superUtility: 1,
    lifeOfParty: 3,
    videoRoomHermit: 4,
    lockerRoomCoach: 4,
    postseasonHero: 0.3,
    helplessFlailing: 5,
    airMailer: 4,
    shakyHands: 4,
    streaky: 8,
    leader: 4,
    hotStarter: 5,
    lateStarter: 5,
    clutch: 6,
    choker: 4,
    workhorse: 6,
    arrogant: 5,
    desperate: 5,
    flamethrower: 5,
    patient: 6,
    jealousy: 4,
    finesse: 6,
    defensiveSpecialist: 5,
    fullTwp: 1,
    kbSpecialist: 1,
    hothead: 4,
    momentum: 4,
    journeyman: 4,
    bornNatural: 4,
    loyal: 4,
    experimental: 4,
    bullet: 4,
    lazyGlove: 3,
    starGlove: 3,
    overconfident: 3,
    social: 4,
    resilient: 4,
    goBig: 4,
    toxic: 2,
    diligence: 4,
    sloth: 3,
    distracted: 3,
    flaunter: 3,
    overexertion: 3,
    prankster: 2,
    inconsistent: 3,
    lustful: 3,
    volatile: 3,
    jitters: 4,
    longWindup: 4,
    shutdown: 3,
    downer: 3,
    lapsing: 3,
    // Sets this UI-only quirk to unavailable.
    loveForTheGame: 0,
  } satisfies Record<PlayerQuirkKey, number>,
} as const;

export interface PlayerQuirkTuning {
  readonly countWeights: readonly { readonly count: number; readonly weight: number }[];
  readonly weights: Readonly<Record<PlayerQuirkKey, number>>;
}
