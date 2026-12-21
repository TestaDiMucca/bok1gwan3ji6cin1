import { spectatorFixture } from './spectator-fixture.ts';
import type { ExhibitionFixture, ExhibitionSnapshot } from '#models/exhibition';
import type { GameForfeit } from '#models/game-result';
import type { PitchingMatchup } from '#simulation/decisions/pitch-contact/pitching';
import { defaultScorer, openingPosition, playGame, type SimulationEngine } from '#simulation/game';
import type { SimulationTuning } from '#simulation/models/tuning';
import { createScorecard, type ScorerVersion } from '#simulation/scoring/score-game';
import { createNotablePlayTracker } from '#simulation/scoring/notable/notable-plays';

export interface FrozenGame {
  readonly disciplineService?: readonly import('#server/baseball/discipline/freeze').DisciplineService[];
  readonly honorContext?: Partial<
    Record<
      'away' | 'home',
      {
        readonly seasonId: string;
        readonly leagueId: string;
        readonly tier: import('#models/league/classification').LeagueClass;
        readonly ecosystem?: import('#models/league/ecosystem').LeagueEcosystem;
      }
    >
  >;
  readonly injuryExposure?: {
    readonly year: number;
    readonly players: readonly import('#server/baseball/players/time/injury').InjuryExposure[];
  };
  readonly awardClocks?: readonly { playerId: string; seasonId: string }[];
  readonly trackGrandSlams?: true;
  readonly readiness?: import('#server/baseball/players/readiness/repository').FrozenReadiness;
  readonly analysis?: Readonly<
    Record<'away' | 'home', import('#server/baseball/league/analysis/pregame').ClubAnalysis>
  >;
  readonly fixture: ExhibitionFixture;
  readonly pitchers: PitchingMatchup;
  readonly tuning: SimulationTuning;
  readonly tuningProfile?: string;
  readonly engine: SimulationEngine;
  readonly scorerVersion?: ScorerVersion;
  readonly pregameForfeit?: GameForfeit;
}

type PlayedSnapshot = Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;

export function createPlayback(
  {
    fixture,
    pitchers,
    tuning,
    engine,
    scorerVersion = defaultScorer(engine),
    pregameForfeit,
  }: FrozenGame,
  options?: import('#simulation/game-v3').GameOptions,
) {
  const visible = spectatorFixture(fixture);
  const generator = playGame(fixture, pitchers, tuning, engine, scorerVersion, options);
  const scores = createScorecard(fixture, scorerVersion);
  const notable = createNotablePlayTracker(fixture);
  const batterId = fixture.away.lineup[0]?.id ?? '';
  const initial = {
    ...visible,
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
        ...visible,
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
        ...visible,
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
    notable.record(event, snapshot.position);
    const atBat = nextAtBat(snapshot.atBat, event, position);
    const lastBallInPlay = event.pitch && event.contact ? event : snapshot.lastBallInPlay;
    const common = { ...visible, position, latest: event, lastBallInPlay, atBat };
    snapshot = result
      ? { ...common, status: 'final', result }
      : {
          ...common,
          status: 'playing',
          lineScore,
          boxScore,
          recentPlays: isNoticeEvent(event)
            ? [...snapshot.recentPlays.slice(-4), event]
            : snapshot.recentPlays,
        };
    return event;
  }

  function notablePlays() {
    return snapshot.status === 'final'
      ? notable.finish(snapshot.result, snapshot.position)
      : undefined;
  }

  return { advance, snapshot: () => snapshot, notablePlays };
}

function nextAtBat(
  previous: import('#models/exhibition').AtBatView,
  event: import('#models/game-result').GameEvent,
  position: import('#models/game-result').GamePosition,
) {
  if ((event.runnerPlay || event.incident) && event.batting !== position.batting)
    return { batterId: position.batterId, pitches: [] };
  const batterId = event.batterId ?? position.batterId;
  const pitches = previous.batterId === batterId ? previous.pitches : [];
  return { batterId, pitches: event.pitch ? [...pitches, event.pitch] : pitches };
}
function isNoticeEvent(event: import('#models/game-result').GameEvent) {
  return Boolean(
    event.play ||
    event.type === 'automaticOut' ||
    event.runnerPlay ||
    event.incident ||
    event.substitutions?.length ||
    event.injuries?.length ||
    event.ejection ||
    event.managerEjection,
  );
}
