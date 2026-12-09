import type { PlayerQuirkKey } from '#models/differentiation';

/** Relative weights among eligible quirks. Super Utility uses its own chance; zero disables it. */
export const playerQuirkTuning = {
  chance: 0.42,
  superUtilityChance: 0.015,
  weights: {
    superUtility: 1,
    lifeOfParty: 4,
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
    loveForTheGame: 0,
  } satisfies Record<PlayerQuirkKey, number>,
} as const;

export interface PlayerQuirkTuning {
  readonly chance: number;
  readonly superUtilityChance?: number;
  readonly weights: Readonly<Record<PlayerQuirkKey, number>>;
}
