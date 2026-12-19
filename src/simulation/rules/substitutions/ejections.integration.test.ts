import { expect, it } from 'vitest';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame } from '#simulation/game';

it('charges the original batter when their replacement strikes out with an inherited count', () => {
  const { away } = exhibitionFixture;
  const batter = away.lineup[0];
  const fixture = {
    ...exhibitionFixture,
    differentiation: { quirks: true, modifiers: false },
    away: {
      ...away,
      lineup: [
        { ...batter, quirks: [{ key: 'hothead' as const, strength: 0.5 }] },
        ...away.lineup.slice(1),
      ],
      available: { bench: [{ ...batter, id: 'substitute' }], relief: [] },
    },
  };
  const tuning = {
    ...standardV16,
    injuries: undefined,
    pitching: { ...standardV16.pitching, zoneRate: 1 },
    batter: {
      ...standardV16.batter,
      zoneSwingRate: 0,
      chaseSwingRate: 0,
      twoStrikeSwingBoost: 0,
    },
    v3: {
      ...standardV16.v3,
      commandMiss: 0,
      pitchMatchup: undefined,
      buntAttempt: 0,
      hothead: { edgeWidth: 2, chance: 0.1 },
    },
  };
  let verified = false;
  for (let seed = 1; seed <= 200 && !verified; seed++) {
    const game = playGame({ ...fixture, seed }, exhibitionPitching, tuning, 7);
    for (let pitch = 0; pitch < 100; pitch++) {
      const current = game.next();
      if (current.done) break;
      const event = current.value.event;
      if (!event.ejection || event.batterId !== batter.id || event.pitch?.countBefore.strikes !== 1)
        continue;
      const next = game.next();
      if (next.done || next.value.event.play?.outcome !== 'strikeout') break;
      expect(next.value.event.batterId).toBe('substitute');
      expect(next.value.event.pitch?.countBefore.strikes).toBe(2);
      expect(next.value.event.play.strikeoutBatterId).toBe(batter.id);
      expect(
        next.value.boxScore.away.batting.find(({ playerId }) => playerId === batter.id),
      ).toMatchObject({ atBats: 1, strikeouts: 1 });
      expect(
        next.value.boxScore.away.batting.find(({ playerId }) => playerId === 'substitute'),
      ).toMatchObject({ atBats: 0, strikeouts: 0 });
      verified = true;
      break;
    }
  }
  expect(verified).toBe(true);
});
