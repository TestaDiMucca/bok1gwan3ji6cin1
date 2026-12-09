import { setTimeout as sleep } from 'node:timers/promises';
import { defaultLeagueRules } from '#data/generation/league-defaults';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { randomFor } from '#helpers/generation/selection';
import type { ExhibitionUpdate } from '#models/exhibition';
import type { GameEvent, TeamLineScore } from '#models/game-result';
import type { LeagueGameScore } from '#models/league/league';
import type { PlayoffGame, PlayoffSeed } from '#models/league/playoffs';
import { pitchDelay } from '#server/games/pacing';
import { createPlayback } from '#server/games/playback';
import { leagueGameInputs } from '#server/league/game/game-inputs';
import { generateLeague, type LeagueSeed } from '#server/seeding/league';
import { projectPlayoffs } from '#simulation/league/postseason/playoff-bracket';
import { seasonFormat } from '#simulation/league/season-format';

type TournamentState = 'waiting' | 'playing' | 'complete' | 'failed';

interface TournamentGame {
  nextPlayAt?: number;
  readonly fixture: PlayoffGame;
  readonly playback: ReturnType<typeof createPlayback>;
  readonly events: GameEvent[];
}

const seed = 4100;
const format = seasonFormat('short');
const rules = { ...defaultLeagueRules, regulationInnings: 3 };

export function createExhibitionTournament(
  pitchMs: () => number,
  onError: (error: unknown) => void,
  paused: () => boolean = () => false,
) {
  const { rosters } = generateLeague({ seed, preset: 'short' });
  const clubs = [rosters[0], rosters[5], rosters[1], rosters[6]];
  const seeds = clubs.map(({ team }, index): PlayoffSeed => ({
    team,
    seed: index + 1,
    berth: 'exhibition',
  }));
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
    return { state, bracket: project().bracket };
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

  return { read, readGame, start, close };
}

function openGame(
  fixture: PlayoffGame,
  games: Map<string, TournamentGame>,
  clubs: readonly LeagueSeed['rosters'][number][],
): TournamentGame {
  function participant(teamId: string) {
    const roster = clubs.find(({ team }) => team.id === teamId);
    if (!roster) throw new Error(`No exhibition roster for ${teamId}.`);
    const prior = [...games.values()].filter(
      ({ fixture }) => fixture.away.id === teamId || fixture.home.id === teamId,
    ).length;
    return { roster, gameNumber: prior + 1 };
  }

  const inputs = leagueGameInputs({
    away: participant(fixture.away.id),
    home: participant(fixture.home.id),
    seed: Math.floor(randomFor(seed, fixture.id)() * 2 ** 32),
    rules,
    phase: 'postseason',
    ...currentSeasonEngine,
  });
  const game = {
    fixture,
    playback: createPlayback({ ...inputs, ...currentSeasonEngine }),
    events: [],
  };
  games.set(fixture.id, game);
  return game;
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
