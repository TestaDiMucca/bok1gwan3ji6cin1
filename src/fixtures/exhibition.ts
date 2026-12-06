import type { ExhibitionFixture } from '#models/exhibition';
import type { PitchingMatchup } from '#simulation/decisions/pitching';

export const exhibitionFixture: ExhibitionFixture = {
  seed: 2000,
  park: 'Foundry Field',
  rules: { regulationInnings: 9, designatedHitter: true, automaticRunner: false },
  away: {
    id: 'breakwater',
    name: 'Breakwater Gulls',
    abbreviation: 'BRK',
    startingPitcher: { id: 'ivo-reyes', name: 'Ivo Reyes', throws: 'left' },
    lineup: [
      { id: 'eli-marin', name: 'Eli Marín', position: 'CF' },
      { id: 'jun-park', name: 'Jun Park', position: 'SS' },
      { id: 'andre-diallo', name: 'André Diallo', position: 'RF' },
      { id: 'mateo-rios', name: 'Mateo Ríos', position: '1B' },
      { id: 'caleb-price', name: 'Caleb Price', position: 'DH' },
      { id: 'riku-mori', name: 'Riku Mori', position: '3B' },
      { id: 'omar-aziz', name: 'Omar Aziz', position: 'LF' },
      { id: 'noah-chen', name: 'Noah Chen', position: 'C' },
      { id: 'daniel-kwan', name: 'Daniel Kwan', position: '2B' },
    ],
  },
  home: {
    id: 'ironwood',
    name: 'Ironwood Foxes',
    abbreviation: 'IRN',
    startingPitcher: { id: 'theo-reed', name: 'Theo Reed', throws: 'right' },
    lineup: [
      { id: 'niko-sato', name: 'Niko Sato', position: '2B' },
      { id: 'isaac-vega', name: 'Isaac Vega', position: 'CF' },
      { id: 'remy-baptiste', name: 'Rémy Baptiste', position: 'LF' },
      { id: 'joel-navarro', name: 'Joel Navarro', position: 'DH' },
      { id: 'luca-conti', name: 'Luca Conti', position: '1B' },
      { id: 'rafael-costa', name: 'Rafael Costa', position: '3B' },
      { id: 'micah-brooks', name: 'Micah Brooks', position: 'RF' },
      { id: 'yusuf-khan', name: 'Yusuf Khan', position: 'C' },
      { id: 'benji-wu', name: 'Benji Wu', position: 'SS' },
    ],
  },
};

export const exhibitionPitching: PitchingMatchup = {
  away: [{ kind: 'fastball', velocity: 93 }, { kind: 'slider', velocity: 84 }, { kind: 'changeup', velocity: 86 }],
  home: [{ kind: 'fastball', velocity: 95 }, { kind: 'curveball', velocity: 79 }, { kind: 'changeup', velocity: 87 }],
};
