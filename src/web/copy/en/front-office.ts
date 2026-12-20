import type { FrontOfficeQuirkKey } from '#models/front-office';
import type { CohesionBand, CohesionFit } from '#models/cohesion';

export const frontOfficeCopy: Record<FrontOfficeQuirkKey, string> = {
  stingy: 'Stingy',
  bigSpender: 'Big spender',
  cashCow: 'Cash cow',
  homegrown: 'Homegrown',
  bargainHunter: 'Bargain hunter',
  contender: 'Contender',
  depthFirst: 'Depth first',
  secondChances: 'Second chances',
  cohesion: 'Cohesion focused',
};

export const frontOfficeManagementCopy = {
  cohesionEstimate: 'Roster cohesion estimate',
  cohesionPlayers: 'Individual estimates',
  cohesionSummary: (band: CohesionBand, average: number, preference: number) =>
    `${band} · ${average.toFixed(2)} · Office preference ${Math.round(preference * 100)}%`,
  cohesionPlayer: (name: string, c: CohesionFit) =>
    `${name} · ${c.fit.toFixed(2)} (interests ${c.interests.toFixed(2)}, Hothead ${c.hothead.toFixed(2)}, Jealousy ${c.jealousy.toFixed(2)}, leadership ${c.leadership.toFixed(2)})`,
  title: 'Front-office policy',
  quirks: 'Front-office items',
  selected: (count: number) => `${count} selected`,
  strength: (name: string) => `${name} strength`,
  neutral: 'Neutral',
  budgetTitle: 'Club budget',
  annualBudget: 'Annual budget',
  fundingMode: 'Funding mode',
  automaticFunding: 'Automatic',
  manualFunding: 'Manual',
  committedSalary: 'Committed salary',
  releasedGuarantees: 'Released guarantees',
  reservedOffers: 'Live offer reservations',
  repairOverruns: 'Authorized repair overruns',
  seasonOrdinal: 'Club season',
  reason: 'Reason for change',
  budgetAction: 'Funding action',
  saveBudget: 'Save budget',
  updateBudget: 'Update funding',
  contractActions: 'Contract actions',
  unsignedPlayer: 'Unsigned player',
  rosterSlot: 'Roster slot',
  salary: 'Annual salary',
  term: 'Seasons',
  assignPlayer: 'Assign player',
  releasePlayer: 'Release player',
  releaseCandidate: 'Reserve player',
  noUnsignedPlayers: 'No unsigned players are available.',
  noRosterSlots: 'No roster slots are available.',
  noReleaseCandidates: 'No reserve contracts can be released.',
};
