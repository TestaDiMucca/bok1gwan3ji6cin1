import { standardV2 } from '#data/simulation/standard-v2';
import { standardV3 } from '#data/simulation/standard-v3';
import { exhibitionFixture, exhibitionPitching, exhibitionV3Fixture } from '#fixtures/exhibition';
import type { ExhibitionScenario } from '#fixtures/exhibition-scenarios';
import type { ExhibitionSnapshot, ExhibitionUpdate } from '#models/exhibition';
import type { GamePitchEvent } from '#models/game-result';
import { createPlayback } from '#server/games/playback';
import { pitchDelay } from '#server/games/pacing';

const scenarioReplayPause = 2_200;

export function createExhibitionSession(pitchMs: number, onError: (error: unknown) => void, scenario?: ExhibitionScenario) {
  const fixture = scenario ? { ...exhibitionFixture, seed: scenario.seed } : exhibitionV3Fixture;
  const playback = createPlayback({
    fixture, pitchers: exhibitionPitching, tuning: scenario ? standardV2 : standardV3, engine: scenario ? 2 : 3,
  });
  let snapshot: ExhibitionSnapshot = { ...fixture, status: 'waiting' };
  const events: GamePitchEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  function advance() {
    try {
      events.push(playback.advance());
      snapshot = playback.snapshot();
      if (snapshot.status === 'playing') {
        const naturalDelay = pitchDelay(pitchMs, snapshot);
        const featured = scenario && events.length === scenario.checkpoint + 1;
        timer = setTimeout(advance, featured ? Math.max(naturalDelay, scenarioReplayPause) : naturalDelay);
      }
    } catch (error) {
      snapshot = { ...fixture, status: 'failed' };
      onError(error);
    }
  }

  function read(after?: number): ExhibitionUpdate {
    const cursor = events.length;
    const unread = after !== undefined && after <= cursor ? events.slice(after) : [];
    return { snapshot, cursor, events: unread };
  }

  function start(): ExhibitionUpdate {
    if (snapshot.status === 'waiting') {
      for (let index = 0; index < (scenario?.checkpoint ?? 0); index++) events.push(playback.advance());
      snapshot = playback.snapshot();
      timer = setTimeout(advance, pitchMs);
    }
    return read();
  }

  return { read, start, close: () => clearTimeout(timer) };
}
