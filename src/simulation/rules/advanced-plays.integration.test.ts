import { describe, expect, it } from 'vitest';
import { standardV2 } from '#data/simulation/profiles/standard-v2';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame } from '#simulation/game';

describe('advanced play games', () => {
  it('keeps ordered outcomes and pitching totals consistent across multiple full games', () => {
    for (const seed of [1, 4, 5, 10, 2000, 2025]) {
      const fixture = { ...exhibitionFixture, seed };
      const frames = [...playGame(fixture, exhibitionPitching, standardV2, 2)];
      for (const { event, position, boxScore } of frames) {
        const play = event.play;
        if (!play?.actions) continue;
        expect(
          play.actions.filter(({ type }) => type === 'run').map(({ playerId }) => playerId),
        ).toEqual(play.scoredPlayerIds);
        expect(play.actions.filter(({ type }) => type === 'out')).toHaveLength(play.outsRecorded);
        expect(boxScore[play.batting].runs).toBe(position.runs[play.batting]);
      }
      const result = frames.at(-1)?.result;
      expect(result).toBeDefined();
      expect(result?.away.runs).not.toBe(result?.home.runs);
    }
  });
});
