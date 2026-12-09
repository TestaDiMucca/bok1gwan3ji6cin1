import { expect, it } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { createPlayback } from './playback.ts';
import { fieldInactiveDelayMs } from './field-view-delay.ts';
import { pitchDelay } from './pacing.ts';

it('caps the field dimming delay at two seconds and otherwise uses half the round break', () => {
  expect(fieldInactiveDelayMs(1_000)).toBe(500);
  expect(fieldInactiveDelayMs(3_000)).toBe(1_500);
  expect(fieldInactiveDelayMs(30_000)).toBe(2_000);
});

it('scales ordinary pitch delays and between-batter waits while preserving defaults and events', () => {
  const original = createPlayback({
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  });
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...exhibitionFixture.away,
      lineup: exhibitionFixture.away.lineup.map((batter) => ({
        ...batter,
        battingProfile: { boxSetup: 1.25 },
      })),
    },
    home: {
      ...exhibitionFixture.home,
      startingPitcher: {
        ...exhibitionFixture.home.startingPitcher,
        pitchingProfile: { pitchPace: 1.75, stretchPace: 1.2 },
      },
    },
  };
  const timed = createPlayback({
    fixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  });
  const observed = new Set<string>();
  while (timed.snapshot().status === 'playing' && observed.size < 4) {
    const event = timed.advance();
    if (!event) throw new Error('Expected an ordinary pitch in the pacing fixture.');
    expect(event).toEqual(original.advance());
    const snapshot = timed.snapshot();
    if (event.batting !== 'away') continue;
    const base = pitchDelay(100, original.snapshot());
    const delay = pitchDelay(100, snapshot);
    expect(pitchDelay(200, snapshot)).toBe(delay * 2);
    expect(pitchDelay(0, snapshot)).toBe(0);
    if (snapshot.position.batting === 'home') {
      expect([base, delay]).toEqual([400, 400]);
      observed.add('change');
    } else if (event.play) {
      expect([base, delay]).toEqual([200, 250]);
      observed.add('batter');
    } else if (snapshot.position.bases.some(Boolean)) {
      expect([base, delay]).toEqual([100, 200]);
      observed.add('stretch');
    } else {
      expect([base, delay]).toEqual([100, 175]);
      observed.add('pitch');
    }
  }
  expect(observed).toEqual(new Set(['change', 'batter', 'pitch', 'stretch']));
});
