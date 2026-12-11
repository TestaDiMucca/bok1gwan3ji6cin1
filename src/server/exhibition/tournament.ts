import { setTimeout as sleep } from 'node:timers/promises';
import { defaultLeagueRules } from '#data/generation/league-defaults';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { randomFor } from '#helpers/generation/selection';
import type { ExhibitionUpdate } from '#models/exhibition';
import type { GameEvent, TeamLineScore } from '#models/game-result';
import type { LeagueGameScore } from '#models/league/league';
import type { PlayoffGame, PlayoffSeed } from '#models/league/playoffs';
import { pitchDelay } from '#server/games/pacing';
import { createPlayback } from '#server/games/playback';
import { leagueGameInputs } from '#server/league/game/game-inputs';
import { isBracketSize, type BracketSize } from '#helpers/bracket/seeded-bracket';
import { generateTournamentClubs, type TournamentClub } from './tournament-clubs.ts';
import { projectPlayoffs } from '#simulation/league/postseason/playoff-bracket';
import { seasonFormat } from '#simulation/league/season-format';
import { differentiationPolicy } from '#data/differentiation/policy';
import { freezeMomentum, gameMomentum } from '#server/league/analysis/momentum-history';
import type { PlayerMomentum } from '#models/exhibition';
import type { SimulationTuning } from '#simulation/models/tuning';

type TournamentState = 'waiting' | 'playing' | 'complete' | 'failed';

interface TournamentGame {
  nextPlayAt?: number;
  readonly fixture: PlayoffGame;
  readonly playback: ReturnType<typeof createPlayback>;
  readonly events: GameEvent[];
}

const seed = 4100;
const defaultTeams: BracketSize = 4;
const format = seasonFormat('short');
const rules = { ...defaultLeagueRules, regulationInnings: 3 };

export function createExhibitionTournament(
  pitchMs: () => number,
  onError: (error: unknown) => void,
  paused: () => boolean = () => false,
) {
  let teams: BracketSize = defaultTeams;
  let clubs = generateTournamentClubs(seed, teams);
  let seeds = clubSeeds(clubs);
  const abort = new AbortController();
  const games = new Map<string, TournamentGame>();
  let state: TournamentState = 'waiting';
  let task: Promise<void> | undefined;

  function project() {
    const played = Array.from(games.values(), (game) => ({
      ...game.fixture,
      status: gameScore(game),
    }));
    return projectPlayoffs(seeds, format, played);
  }

  function read() {
    return { state, teams, bracket: project().bracket };
  }

  function setTeams(count: number) {
    if (state !== 'waiting' || !isBracketSize(count)) return undefined;
    teams = count;
    clubs = generateTournamentClubs(seed, teams);
    seeds = clubSeeds(clubs);
    return read();
  }

  function readGame(id: string, after?: number): ExhibitionUpdate | undefined {
    const game = games.get(id);
    if (!game) return undefined;
    const cursor = game.events.length;
    return {
      fieldResumeInMs:
        game.nextPlayAt === undefined ? undefined : Math.max(0, game.nextPlayAt - Date.now()),
      snapshot: game.playback.snapshot(),
      cursor,
      events: after === undefined ? [] : game.events.slice(Math.max(after, cursor - 40)),
    };
  }

  function start() {
    if (state === 'waiting') {
      state = 'playing';
      task = playTournament().catch((error: unknown) => {
        if (abort.signal.aborted) return;
        state = 'failed';
        abort.abort();
        onError(error);
      });
    }
    return read();
  }

  async function playTournament() {
    let projection = project();
    for (let slate = 1; projection.nextGames.length > 0; slate++) {
      const fixtures = projection.nextGames.map((matchup) => ({
        ...matchup,
        id: `${matchup.seriesId}-${matchup.gameNumber}`,
        slate,
      }));
      const slateGames = fixtures.map((fixture) => openGame(fixture, games, clubs));
      await Promise.all(slateGames.map((game) => playGame(game, pitchMs, abort.signal, paused)));
      projection = project();
      if (projection.nextGames.length > 0)
        await sleep(pitchMs() * 4, undefined, { signal: abort.signal });
    }
    if (!projection.bracket.champion)
      throw new Error('Exhibition tournament stopped without a champion.');
    state = 'complete';
  }

  async function close() {
    abort.abort();
    await task;
  }

  return { read, readGame, setTeams, start, close };
}

function openGame(
  fixture: PlayoffGame,
  games: Map<string, TournamentGame>,
  clubs: readonly TournamentClub[],
): TournamentGame {
  const tuning: SimulationTuning = leagueTuningProfiles[currentSeasonEngine.tuningProfile];
  const enabled = Boolean(tuning.v3?.extendedQuirks?.momentum && tuning.differentiation?.quirks);
  const history = enabled ? tournamentMomentum(games) : {};
  function participant(teamId: string) {
    const roster = clubs.find(({ team }) => team.id === teamId);
    if (!roster) throw new Error(`No exhibition roster for ${teamId}.`);
    const prior = [...games.values()].filter(
      ({ fixture }) => fixture.away.id === teamId || fixture.home.id === teamId,
    ).length;
    return {
      roster: {
        ...roster,
        lineup: freezeMomentum(roster.lineup, history),
        bench: freezeMomentum(roster.bench, history),
        rotation: freezeMomentum(roster.rotation, history),
        bullpen: freezeMomentum(roster.bullpen, history),
      },
      gameNumber: prior + 1,
    };
  }

  const inputs = leagueGameInputs({
    away: participant(fixture.away.id),
    home: participant(fixture.home.id),
    seed: Math.floor(randomFor(seed, fixture.id)() * 2 ** 32),
    rules,
    phase: 'postseason',
    ...currentSeasonEngine,
  });
  const fixtureWithPolicy = enabled
    ? {
        ...inputs.fixture,
        differentiation: tuning.differentiation,
        differentiationPolicy,
      }
    : inputs.fixture;
  const game = {
    fixture,
    playback: createPlayback({ ...inputs, fixture: fixtureWithPolicy, ...currentSeasonEngine }),
    events: [],
  };
  games.set(fixture.id, game);
  return game;
}

export function tournamentMomentum(games: ReadonlyMap<string, TournamentGame>) {
  const history: Record<string, PlayerMomentum> = {};
  for (const [id, game] of games) {
    const snapshot = game.playback.snapshot();
    if (snapshot.status !== 'final') continue;
    Object.assign(
      history,
      gameMomentum(id, snapshot.result.away, snapshot.result.home, snapshot.result.forfeit, {
        fixture: snapshot,
        engine: currentSeasonEngine.engine,
      }),
    );
  }
  return history;
}

async function playGame(
  game: TournamentGame,
  pitchMs: () => number,
  signal: AbortSignal,
  paused: () => boolean = () => false,
) {
  let snapshot = game.playback.snapshot();
  while (snapshot.status === 'playing') {
    while (paused() && !signal.aborted) await sleep(250, undefined, { signal });
    const delay = pitchDelay(pitchMs(), snapshot);
    game.nextPlayAt = Date.now() + delay;
    await sleep(delay, undefined, { signal });
    while (paused() && !signal.aborted) await sleep(250, undefined, { signal });
    const event = game.playback.advance();
    if (event) game.events.push(event);
    snapshot = game.playback.snapshot();
  }
}

function gameScore({ playback }: TournamentGame): LeagueGameScore {
  const snapshot = playback.snapshot();
  const score = snapshot.status === 'final' ? snapshot.result : snapshot.lineScore;
  const { inning, batting } = snapshot.position;
  return {
    state: snapshot.status === 'final' ? 'final' : 'live',
    inning,
    batting,
    away: line(score.away),
    home: line(score.home),
  };
}

function line({ runs, hits, errors, innings }: TeamLineScore): TeamLineScore {
  return { runs, hits, errors, innings };
}

function clubSeeds(clubs: readonly TournamentClub[]) {
  return clubs.map(({ team }, index): PlayoffSeed => ({
    team,
    seed: index + 1,
    berth: 'exhibition',
  }));
}
