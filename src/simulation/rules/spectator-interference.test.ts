import { expect, it } from 'vitest';
import { resolveV3Play } from '#simulation/decisions/pitch-contact/contact-v3';

it('retires the batter and holds runners when a spectator prevents a catch', () => {
  const point = { x: 0, y: 1 };
  const play = resolveV3Play(
    {
      outcome: 'flyout',
      tagUp: 'safe',
      contact: {
        ...point,
        kind: 'flyBall',
        launchAngle: 30,
        spectatorInterference: {
          point,
          spectatorPoint: point,
          atMs: 3000,
          fielder: 'CF',
          fielderId: 'center',
          wouldClearWall: true,
        },
      },
    },
    { batterId: 'b', bases: [null, null, 'r3'], outs: 2 },
  );
  expect(play).toMatchObject({ outsRecorded: 1, scoredPlayerIds: [], bases: [null, null, 'r3'] });
  expect(play.liveBallRulings?.[0].kind).toBe('spectatorInterference');
});
