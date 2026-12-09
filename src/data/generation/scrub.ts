/** Initial scrub identities and rules. These do not create league or club records. */
export const scrubDefaults = {
  schedule: { enabled: true, time: '18:00', lineupLeadMs: 3_600_000 },
  park: 'Scrub Park',
  rules: {
    regulationInnings: 9,
    designatedHitter: false,
    automaticRunner: true,
    sharedReserves: true,
  },
  away: {
    id: 'scrub-away',
    name: 'Scrub Away',
    abbreviation: 'SCA',
    primaryColor: '#295444',
    secondaryColor: '#dce3c6',
  },
  home: {
    id: 'scrub-home',
    name: 'Scrub Home',
    abbreviation: 'SCH',
    primaryColor: '#285d83',
    secondaryColor: '#d8e6ed',
  },
} as const;
