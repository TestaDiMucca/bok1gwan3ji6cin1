import { expect, it } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import type { ExhibitionTeam } from '#models/exhibition';
import { availableSubstitutes } from './reserve-availability.ts';

it('removes reserves who have entered either batting or pitching, including cross-role appearances', () => {
  const team: ExhibitionTeam = {
    ...exhibitionFixture.away,
    available: {
      bench: [
        { id: 'b1', name: 'Bench One', position: 'C' },
        { id: 'b2', name: 'Bench Two', position: 'SS' },
      ],
      relief: [
        {
          id: 'p1',
          name: 'Pitcher One',
          throws: 'right',
          repertoire: exhibitionPitching.home,
          workloadRole: 'short',
        },
        {
          id: 'p2',
          name: 'Pitcher Two',
          throws: 'right',
          repertoire: exhibitionPitching.home,
          workloadRole: 'long',
        },
      ],
    },
  };
  const score = createScorecard({ ...exhibitionFixture, away: team }, 3);
  score.enterBatter('away', 'p1', 0, 'PH');
  score.enterPitcher('away', 'b1');
  const available = availableSubstitutes(team, score.boxScore().away);
  expect(available.bench.map(({ id }) => id)).toEqual(['b2']);
  expect(available.relief.map(({ id }) => id)).toEqual(['p2']);
});
