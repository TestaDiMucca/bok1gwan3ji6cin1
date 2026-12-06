import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import type { AtBatView, ExhibitionSnapshot, ExhibitionUpdate } from '#models/exhibition';
import type { GamePitchEvent } from '#models/game-result';
import { openingPosition, playGame } from '#simulation/game';
import { createScorecard } from '#simulation/scoring/score-game';

export function createExhibitionSession(pitchMs: number, onError: (error: unknown) => void) {
  const betweenBattersMs = pitchMs * 2;
  const betweenHalfInningsMs = pitchMs * 4;
  let snapshot: ExhibitionSnapshot = { ...exhibitionFixture, status: 'waiting' };
  const events: GamePitchEvent[] = [];
  const game = playGame(exhibitionFixture, exhibitionPitching, exhibitionTuning);
  let recentPlays: readonly GamePitchEvent[] = [];
  let lastBallInPlay: GamePitchEvent | null = null;
  let atBat: AtBatView = { batterId: exhibitionFixture.away.lineup[0].id, pitches: [] };
  let timer: ReturnType<typeof setTimeout> | undefined;

  function advance() {
    try {
      const frame = game.next();
      if (frame.done) throw new Error('The exhibition ended without a result.');
      const { event, position, lineScore, boxScore, result } = frame.value;
      events.push(event);
      if (event.contact) lastBallInPlay = event;
      atBat = {
        batterId: event.batterId,
        pitches: atBat.batterId === event.batterId ? [...atBat.pitches, event.pitch] : [event.pitch],
      };

      if (result) {
        snapshot = { ...exhibitionFixture, status: 'final', result, position, latest: event, atBat, lastBallInPlay };
        return;
      }

      if (event.play) recentPlays = [...recentPlays.slice(-4), event];
      snapshot = { ...exhibitionFixture, status: 'playing', position, lineScore, boxScore, latest: event, recentPlays, atBat, lastBallInPlay };

      const delay = position.batting !== event.batting ? betweenHalfInningsMs : event.play ? betweenBattersMs : pitchMs;
      timer = setTimeout(advance, delay);
    } catch (error) {
      snapshot = { ...exhibitionFixture, status: 'failed' };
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
      const scorecard = createScorecard(exhibitionFixture);
      snapshot = {
        ...exhibitionFixture, status: 'playing', position: openingPosition(exhibitionFixture),
        lineScore: scorecard.lineScore(), boxScore: scorecard.boxScore(), latest: null, recentPlays, atBat, lastBallInPlay,
      };
      timer = setTimeout(advance, pitchMs);
    }
    return read();
  }

  function close() {
    clearTimeout(timer);
    game.return();
  }

  return { read, start, close };
}
