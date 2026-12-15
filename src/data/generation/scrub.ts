/** Sets Scrub's schedule, park, rules, and team identities without creating league records. */
export const scrubDefaults = {
  schedule: { enabled: true, time: '18:00', lineupLeadMs: 3_600_000 },
  park: 'A Local Ballpark',
  rules: {
    regulationInnings: 9,
    designatedHitter: false,
    automaticRunner: true,
    sharedReserves: true,
  },
  away: {
    id: 'scrub-away',
    name: 'Scrub League Away',
    abbreviation: 'SCA',
    primaryColor: '#295444',
    secondaryColor: '#dce3c6',
  },
  home: {
    id: 'scrub-home',
    name: 'Scrub League Home',
    abbreviation: 'SCH',
    primaryColor: '#833128',
    secondaryColor: '#d8e6ed',
  },
} as const;
