import type { ExhibitionFixture } from '#models/exhibition';
import type { PitchingMatchup } from '#simulation/decisions/pitch-contact/pitching';

/**
 * Used for v1 simulation testing. May be deprecated now that generation is more robust.
 */

export const exhibitionFixture: ExhibitionFixture = {
  seed: 2000,
  park: 'Foundry Field',
  rules: { regulationInnings: 9, designatedHitter: true, automaticRunner: false },
  away: {
    id: 'breakwater',
    name: 'Breakwater Gulls',
    abbreviation: 'BRK',
    startingPitcher: {
      id: 'ivo-reyes',
      name: 'Ivo Reyes',
      firstName: 'Ivo',
      lastName: 'Reyes',
      throws: 'left',
    },
    lineup: [
      { id: 'eli-marin', name: 'Eli Marín', firstName: 'Eli', lastName: 'Marín', position: 'CF' },
      { id: 'jun-park', name: 'Jun Park', firstName: 'Jun', lastName: 'Park', position: 'SS' },
      {
        id: 'andre-diallo',
        name: 'André Diallo',
        firstName: 'André',
        lastName: 'Diallo',
        position: 'RF',
      },
      {
        id: 'mateo-rios',
        name: 'Mateo Ríos',
        firstName: 'Mateo',
        lastName: 'Ríos',
        position: '1B',
      },
      {
        id: 'caleb-price',
        name: 'Caleb Price',
        firstName: 'Caleb',
        lastName: 'Price',
        position: 'DH',
      },
      { id: 'riku-mori', name: 'Riku Mori', firstName: 'Riku', lastName: 'Mori', position: '3B' },
      { id: 'omar-aziz', name: 'Omar Aziz', firstName: 'Omar', lastName: 'Aziz', position: 'LF' },
      { id: 'noah-chen', name: 'Noah Chen', firstName: 'Noah', lastName: 'Chen', position: 'C' },
      {
        id: 'daniel-kwan',
        name: 'Daniel Kwan',
        firstName: 'Daniel',
        lastName: 'Kwan',
        position: '2B',
      },
    ],
  },
  home: {
    id: 'ironwood',
    name: 'Ironwood Foxes',
    abbreviation: 'IRN',
    startingPitcher: {
      id: 'theo-reed',
      name: 'Theo Reed',
      firstName: 'Theo',
      lastName: 'Reed',
      throws: 'right',
    },
    lineup: [
      { id: 'niko-sato', name: 'Niko Sato', firstName: 'Niko', lastName: 'Sato', position: '2B' },
      {
        id: 'isaac-vega',
        name: 'Isaac Vega',
        firstName: 'Isaac',
        lastName: 'Vega',
        position: 'CF',
      },
      {
        id: 'remy-baptiste',
        name: 'Rémy Baptiste',
        firstName: 'Rémy',
        lastName: 'Baptiste',
        position: 'LF',
      },
      {
        id: 'joel-navarro',
        name: 'Joel Navarro',
        firstName: 'Joel',
        lastName: 'Navarro',
        position: 'DH',
      },
      {
        id: 'luca-conti',
        name: 'Luca Conti',
        firstName: 'Luca',
        lastName: 'Conti',
        position: '1B',
      },
      {
        id: 'rafael-costa',
        name: 'Rafael Costa',
        firstName: 'Rafael',
        lastName: 'Costa',
        position: '3B',
      },
      {
        id: 'micah-brooks',
        name: 'Micah Brooks',
        firstName: 'Micah',
        lastName: 'Brooks',
        position: 'RF',
      },
      { id: 'yusuf-khan', name: 'Yusuf Khan', firstName: 'Yusuf', lastName: 'Khan', position: 'C' },
      { id: 'benji-wu', name: 'Benji Wu', firstName: 'Benji', lastName: 'Wu', position: 'SS' },
    ],
  },
};

// A full game with steals, fielding errors, and several plays at the bases.
export const exhibitionV3Fixture: ExhibitionFixture = { ...exhibitionFixture, seed: 2028 };

export const exhibitionPitching: PitchingMatchup = {
  away: [
    { kind: 'fastball', velocity: 93 },
    { kind: 'slider', velocity: 84 },
    { kind: 'changeup', velocity: 86 },
  ],
  home: [
    { kind: 'fastball', velocity: 95 },
    { kind: 'curveball', velocity: 79 },
    { kind: 'changeup', velocity: 87 },
  ],
};

function shortStaff(team: ExhibitionFixture['home']): ExhibitionFixture['home'] {
  return {
    ...team,
    lineup: [
      ...team.lineup.filter(({ position }) => position !== 'DH'),
      { ...team.startingPitcher, position: 'P', trainedPitcher: true },
    ],
    available: { bench: [], relief: [] },
  };
}

export const emergencyExhibitionFixture: ExhibitionFixture = {
  ...exhibitionFixture,
  seed: 2002,
  rules: { ...exhibitionFixture.rules, regulationInnings: 2, designatedHitter: false },
  away: shortStaff(exhibitionFixture.away),
  home: shortStaff(exhibitionFixture.home),
};
