import type { LeagueCreation } from '#models/league/creation';
import { defaultLeagueRules } from './league-defaults.ts';

export function emptyLeagueCreation(id: string, worldRevision: number): LeagueCreation {
  return {
    version: 1,
    name: '',
    motto: '',
    classification: 'sun',
    accent: 'forest',
    color: '#295444',
    logoId: null,
    portraitCaps: true,
    defaultLetterLogos: false,
    seed: 2000,
    locale: 'en-US',
    worldRevision,
    divisions: [
      { id: `${id}-d1`, name: 'North' },
      { id: `${id}-d2`, name: 'South' },
    ],
    teams: [],
    season: {
      seed: 2000,
      preset: 'full',
      mode: 'constant',
      openingDate: '',
      partner: '',
      rules: { ...defaultLeagueRules, emergencyPitchingMargin: 8 },
    },
  };
}
