import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { standardV1 } from '#data/simulation/profiles/standard-v1';
import { standardV2 } from '#data/simulation/profiles/standard-v2';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { matchesLiveCheckpoint } from '#server/league/history/game-checkpoints';
import { createPlayback } from './playback.ts';

describe('legacy live checkpoint replay', () => {
  it.each([
    [
      1,
      standardV1,
      '84691490bb7c8af2045c64f33b95e66e39259a1f6137efd1014d26ea54a7f5db',
      '487f2cb16b5270b830ac7970dd3d2dd6f3609ab70fc54da1aa38fb733f50a564',
    ],
    [
      2,
      standardV2,
      '523e3e0e622f27d6244d7ee616f43b3a68b01d252362e37c0bbbefca6558ed89',
      '77f4fe4a2e227eace0408409db7f413138822d0f08dc9778391ae464ce36abd8',
    ],
  ] as const)(
    'preserves engine %i events and snapshot at pitch 73',
    (engine, tuning, eventsHash, snapshotHash) => {
      const inputs = { fixture: exhibitionFixture, pitchers: exhibitionPitching, tuning, engine };
      const playback = createPlayback(inputs);
      const events = createHash('sha256');
      for (let index = 0; index < 73; index++) events.update(JSON.stringify(playback.advance()));
      const saved = JSON.stringify(playback.snapshot());
      expect(events.digest('hex')).toBe(eventsHash);
      expect(createHash('sha256').update(saved).digest('hex')).toBe(snapshotHash);

      const resumed = createPlayback(inputs);
      for (let index = 0; index < 73; index++) resumed.advance();
      expect(matchesLiveCheckpoint(resumed.snapshot(), saved)).toBe(true);
      expect(resumed.advance()).toEqual(playback.advance());
    },
  );
});
