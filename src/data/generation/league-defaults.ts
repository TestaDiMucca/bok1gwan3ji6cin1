import type { ClubStyle, LeagueRules } from '#models/league/league';
import type { BatterProfile, PitcherProfile } from '#models/player-profile';
import type { LeagueTuningId } from '#data/simulation/league-tuning';

// Sets the default seed for a newly created league.
export const defaultLeagueSeed = 2000;
// Selects the tuning profile for a new league.
export const defaultLeagueTuning = 'standard-v3' satisfies LeagueTuningId;
// Sets the default game rules for a new league.
export const defaultLeagueRules: LeagueRules = {
  regulationInnings: 9,
  designatedHitter: true,
  regularSeasonAutomaticRunner: true,
  postseasonAutomaticRunner: false,
};

// Maps club styles to the batting and pitching adjustments used during generation.
export const clubStyles: Readonly<
  Record<ClubStyle, { batting: BatterProfile; pitching: PitcherProfile }>
> = {
  balanced: { batting: {}, pitching: {} },
  contact: { batting: { contact: 0.18, power: -0.1 }, pitching: {} },
  power: { batting: { contact: -0.1, power: 0.18 }, pitching: {} },
  groundBall: { batting: {}, pitching: { whiff: -0.08, groundBallTendency: 0.18 } },
  strikeout: { batting: {}, pitching: { whiff: 0.18, groundBallTendency: -0.08 } },
};
