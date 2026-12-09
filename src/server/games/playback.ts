import type { ExhibitionFixture, ExhibitionSnapshot } from '#models/exhibition';
import type { GameForfeit } from '#models/game-result';
import type { PitchingMatchup } from '#simulation/decisions/pitch-contact/pitching';
import { defaultScorer, openingPosition, playGame, type SimulationEngine } from '#simulation/game';
import type { SimulationTuning } from '#simulation/models/tuning';
import { createScorecard, type ScorerVersion } from '#simulation/scoring/score-game';

export interface FrozenGame {
  readonly fixture: ExhibitionFixture;
  readonly pitchers: PitchingMatchup;
  readonly tuning: SimulationTuning;
  readonly tuningProfile?: string;
  readonly engine: SimulationEngine;
  readonly scorerVersion?: ScorerVersion;
  readonly pregameForfeit?: GameForfeit;
}

type PlayedSnapshot = Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;

export function createPlayback({
  fixture,
  pitchers,
  tuning,
  engine,
  scorerVersion = defaultScorer(engine),
  pregameForfeit,
}: FrozenGame) {
  const generator = playGame(fixture, pitchers, tuning, engine, scorerVersion);
  const scores = createScorecard(fixture, scorerVersion);
  const batterId = fixture.away.lineup[0]?.id ?? '';
  const initial = {
    ...fixture,
    latest: null,
    lastBallInPlay: null,
    atBat: { batterId, pitches: [] },
  };
  let snapshot: PlayedSnapshot = pregameForfeit
    ? {
        ...initial,
        status: 'final',
        position: {
          batterId,
          inning: 1,
          batting: 'away',
          outs: 0,
          count: { balls: 0, strikes: 0 },
          bases: [null, null, null],
          runs: { away: 0, home: 0 },
        },
        result: { ...scores.boxScore(), forfeit: pregameForfeit, plays: [] },
      }
    : {
        ...fixture,
        status: 'playing',
        position: openingPosition(fixture, engine),
        lineScore: scores.lineScore(),
        boxScore: scores.boxScore(),
        latest: null,
        recentPlays: [],
        lastBallInPlay: null,
        atBat: initial.atBat,
      };

  function advance() {
    if (snapshot.status === 'final') throw new Error('Cannot advance a final game.');
    const frame = generator.next();
    if (frame.done) {
      if (!frame.value) throw new Error('The game ended without a result.');
      snapshot = {
        ...fixture,
        status: 'final',
        position: frame.value.position,
        result: frame.value.result,
        latest: snapshot.latest,
        lastBallInPlay: snapshot.lastBallInPlay,
        atBat: snapshot.atBat,
      };
      return undefined;
    }
    const { event, position, lineScore, boxScore, result } = frame.value;
    const previous = snapshot.atBat;
    const atBat =
      event.runnerPlay && event.batting !== position.batting
        ? { batterId: position.batterId, pitches: [] }
        : {
            batterId: event.batterId,
            pitches:
              previous.batterId === event.batterId
                ? [...previous.pitches, event.pitch]
                : [event.pitch],
          };
    const lastBallInPlay = event.contact ? event : snapshot.lastBallInPlay;
    const common = { ...fixture, position, latest: event, lastBallInPlay, atBat };
    snapshot = result
      ? { ...common, status: 'final', result }
      : {
          ...common,
          status: 'playing',
          lineScore,
          boxScore,
          recentPlays:
            event.play || event.runnerPlay || event.substitutions?.length || event.injuries?.length
              ? [...snapshot.recentPlays.slice(-4), event]
              : snapshot.recentPlays,
        };
    return event;
  }

  return { advance, snapshot: () => snapshot };
}
