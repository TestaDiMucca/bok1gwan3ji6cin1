import { describe, expect, it } from 'vitest';
import { standardV5 } from '#data/simulation/profiles/standard-v5';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import type { ExhibitionTeam } from '#models/exhibition';
import { playGame } from '#simulation/game';

function nonDh(team: ExhibitionTeam): ExhibitionTeam {
  const starter = { ...team.startingPitcher, trainedPitcher: true };
  return {
    ...team,
    startingPitcher: starter,
    available: { bench: [], relief: [] },
    lineup: [
      ...team.lineup.filter(({ position }) => position !== 'DH'),
      { ...starter, position: 'P' },
    ],
  };
}

const thin = {
  ...exhibitionFixture,
  seed: 2002,
  away: nonDh(exhibitionFixture.away),
  home: nonDh(exhibitionFixture.home),
  rules: { ...exhibitionFixture.rules, designatedHitter: false },
};

describe('emergency lineup games', () => {
  it('atomically uses nine defenders and keeps the batting slots when an active fielder pitches', () => {
    const tuning = {
      ...standardV5,
      staff: {
        ...standardV5.staff,
        manager: { ...standardV5.staff.manager, hookThreshold: 0, preservation: 0 },
      },
    };
    const fixture = { ...thin, rules: { ...thin.rules, regulationInnings: 2 } };
    const frames = [...playGame(fixture, exhibitionPitching, tuning, 7)];
    const switched = frames.find(({ event }) =>
      event.substitutions?.some(({ reason }) => reason === 'emergencyPitcher'),
    );
    expect(switched?.event.inning).toBeGreaterThan(2);
    expect(switched?.event.substitutions).toMatchObject([
      {
        incomingId: thin.home.lineup[0].id,
        outgoingId: thin.home.lineup[0].id,
        slot: 0,
        position: 'P',
      },
      {
        incomingId: thin.home.startingPitcher.id,
        outgoingId: thin.home.startingPitcher.id,
        slot: 8,
        position: '2B',
      },
    ]);
    expect(new Set(Object.values(switched?.event.fielders ?? {})).size).toBe(9);
  });

  it('permits one club to decline the DH while the other continues using it', () => {
    const mixed = { ...exhibitionFixture, home: thin.home };
    const game = [...playGame(mixed, exhibitionPitching, standardV5, 7)];
    const batting = game.flatMap(({ event }) => (event.play ? [event.play.batterId] : []));
    expect(batting).toContain(mixed.home.startingPitcher.id);
    expect(batting).not.toContain(mixed.away.startingPitcher.id);
  });

  it.each([
    { inning: 2, countsStats: false },
    { inning: 6, countsStats: true },
  ])(
    'returns a no-pitch forfeit in inning $inning when every defensive option is exhausted',
    ({ inning, countsStats }) => {
      const game = playGame(thin, exhibitionPitching, standardV5, 7, 3, {
        injuredPitcher: (event) => event.side === 'home' && event.inning === inning,
      });
      let latestSequence = 0;
      for (let next = game.next(); ; next = game.next()) {
        if (next.done) {
          expect(next.value).toMatchObject({
            forfeit: { losingSide: 'home', inning, stage: 'inGame', countsStats },
            result: { forfeit: { losingSide: 'home', countsStats } },
          });
          expect(latestSequence).toBeGreaterThan(0);
          break;
        }
        expect(next.value.event.inning).toBeLessThan(inning);
        latestSequence = next.value.event.sequence;
      }
    },
  );
});
