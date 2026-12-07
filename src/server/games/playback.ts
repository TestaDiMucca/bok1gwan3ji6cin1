import type { ExhibitionFixture, ExhibitionSnapshot } from '#models/exhibition';
import type { PitchingMatchup } from '#simulation/decisions/pitching';
import { openingPosition, playGame, type SimulationEngine } from '#simulation/game';
import type { SimulationTuning } from '#simulation/models/tuning';
import { createScorecard } from '#simulation/scoring/score-game';

export interface FrozenGame {
  readonly fixture: ExhibitionFixture;
  readonly pitchers: PitchingMatchup;
  readonly tuning: SimulationTuning;
  readonly engine: SimulationEngine;
  readonly scorerVersion?: 1 | 2;
}

type PlayedSnapshot = Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;

export function createPlayback({ fixture, pitchers, tuning, engine, scorerVersion = engine === 3 ? 2 : 1 }: FrozenGame) {
  const generator = playGame(fixture, pitchers, tuning, engine, scorerVersion);
  const scores = createScorecard(fixture, scorerVersion);
  let snapshot: PlayedSnapshot = {
    ...fixture, status: 'playing', position: openingPosition(fixture), lineScore: scores.lineScore(), boxScore: scores.boxScore(),
    latest: null, recentPlays: [], lastBallInPlay: null, atBat: { batterId: fixture.away.lineup[0].id, pitches: [] },
  };

  function advance() {
    if (snapshot.status === 'final') throw new Error('Cannot advance a final game.');
    const frame = generator.next();
    if (frame.done) throw new Error('The game ended without a result.');
    const { event, position, lineScore, boxScore, result } = frame.value;
    const previous = snapshot.atBat;
    const atBat = event.runnerPlay && event.batting !== position.batting
      ? { batterId: position.batterId, pitches: [] }
      : {
        batterId: event.batterId,
        pitches: previous.batterId === event.batterId ? [...previous.pitches, event.pitch] : [event.pitch],
      };
    const lastBallInPlay = event.contact ? event : snapshot.lastBallInPlay;
    const common = { ...fixture, position, latest: event, lastBallInPlay, atBat };
    snapshot = result
      ? { ...common, status: 'final', result }
      : { ...common, status: 'playing', lineScore, boxScore,
        recentPlays: event.play || event.runnerPlay ? [...snapshot.recentPlays.slice(-4), event] : snapshot.recentPlays };
    return event;
  }

  return { advance, snapshot: () => snapshot };
}
