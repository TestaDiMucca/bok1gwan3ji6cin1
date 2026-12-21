import { gameModifierPolicyV2 } from '#data/simulation/game-modifiers';
import { chooseGameModifier } from '#simulation/differentiation/game-modifiers';
import { spectatorFixture, spectatorSnapshot } from '#server/baseball/simulation/games/spectator-fixture';
import { standardV2 } from '#data/simulation/profiles/standard-v2';
import { standardV5 } from '#data/simulation/profiles/standard-v5';
import { exhibitionCoverageTuning } from '#data/simulation/exhibition-tuning';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import {
  emergencyExhibitionFixture,
  exhibitionFixture,
  exhibitionPitching,
  exhibitionV3Fixture,
} from '#fixtures/exhibition';
import type { ExhibitionScenario } from '#fixtures/exhibition-scenarios';
import type { ExhibitionSnapshot, ExhibitionUpdate } from '#models/exhibition';
import type { GameEvent } from '#models/game-result';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { pitchDelay } from '#server/baseball/simulation/games/pacing';
import { adminGameModifiers } from '#server/baseball/simulation/games/admin-modifiers';

const scenarioReplayPause = 2_200;

function scenarioPlayback(scenario?: ExhibitionScenario) {
  if (scenario?.id === 'emergency-lineup') {
    const { staff } = standardV5;
    return {
      base: emergencyExhibitionFixture,
      tuning: {
        ...standardV5,
        staff: { ...staff, manager: { ...staff.manager, hookThreshold: 0, preservation: 0 } },
      },
      engine: 7,
    } as const;
  }
  return scenario
    ? ({
        base: { ...exhibitionFixture, seed: scenario.seed },
        tuning: standardV2,
        engine: 2,
      } as const)
    : {
        base: exhibitionV3Fixture,
        tuning: exhibitionCoverageTuning,
        engine: currentSeasonEngine.engine,
      };
}

export function createExhibitionSession(
  pitchMs: () => number,
  onError: (error: unknown) => void,
  scenario?: ExhibitionScenario,
  paused: () => boolean = () => false,
  game?: FrozenGame,
) {
  const { base, tuning, engine } = scenarioPlayback(scenario);
  const initialFixture = {
    ...base,
    away: { ...base.away, primaryColor: '#285c72', secondaryColor: '#dbddc9' },
    home: { ...base.home, primaryColor: '#7e3929', secondaryColor: '#f4c786' },
  };
  const gameModifier =
    !scenario && engine >= 7 ? chooseGameModifier(initialFixture, gameModifierPolicyV2) : undefined;
  const fixture =
    game?.fixture ?? (gameModifier ? { ...initialFixture, gameModifier } : initialFixture);
  const playback = createPlayback(
    game ?? { fixture, pitchers: exhibitionPitching, tuning, engine },
  );
  let snapshot: ExhibitionSnapshot = { ...spectatorFixture(fixture), status: 'waiting' };
  const events: GameEvent[] = [];
  let nextPlayAt: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function advance() {
    if (paused()) {
      timer = setTimeout(advance, 250);
      return;
    }
    try {
      const next = playback.advance();
      if (next) events.push(next);
      snapshot = playback.snapshot();
      if (snapshot.status === 'playing') {
        const naturalDelay = pitchDelay(pitchMs(), snapshot);
        const featured = scenario && events.length === scenario.checkpoint + 1;
        const delay = featured ? Math.max(naturalDelay, scenarioReplayPause) : naturalDelay;
        nextPlayAt = Date.now() + delay;
        timer = setTimeout(advance, delay);
      }
    } catch (error) {
      snapshot = { ...spectatorFixture(fixture), status: 'failed' };
      onError(error);
    }
  }

  function read(after?: number): ExhibitionUpdate {
    const cursor = events.length;
    const unread = after !== undefined && after <= cursor ? events.slice(after) : [];
    return {
      snapshot: spectatorSnapshot(snapshot),
      cursor,
      events: unread,
      fieldResumeInMs:
        snapshot.status === 'playing' && nextPlayAt !== undefined
          ? Math.max(0, nextPlayAt - Date.now())
          : undefined,
    };
  }

  function start(): ExhibitionUpdate {
    if (snapshot.status === 'waiting') {
      for (let index = 0; index < (scenario?.checkpoint ?? 0); index++) {
        const event = playback.advance();
        if (event) events.push(event);
      }
      snapshot = playback.snapshot();
      nextPlayAt = Date.now() + pitchMs();
      timer = setTimeout(advance, pitchMs());
    }
    return read();
  }

  return {
    read,
    start,
    adminModifiers: () => adminGameModifiers(fixture, events),
    close: () => clearTimeout(timer),
  };
}
