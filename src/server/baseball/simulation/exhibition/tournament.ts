import { setTimeout as sleep } from 'node:timers/promises';
import { defaultLeagueRules } from '#data/generation/league-defaults';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { randomFor } from '#helpers/generation/selection';
import type { ExhibitionSnapshot, ExhibitionUpdate } from '#models/exhibition';
import type { GameEvent, TeamLineScore } from '#models/game-result';
import type { LeagueGameScore } from '#models/league/league';
import type { FrozenManagerStrategy } from '#models/league/manager-strategy';
import type { PlayoffGame, PlayoffSeed } from '#models/league/playoffs';
import { pitchDelay } from '#server/baseball/simulation/games/pacing';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { leagueGameInputs } from '#server/baseball/league/game/game-inputs';
import { freezeCivicSupport } from '#server/world/civic/game-support';
import { isBracketSize, type BracketSize } from '#helpers/bracket/seeded-bracket';
import { generateTournamentClubs, type TournamentClub } from './tournament-clubs.ts';
import { projectPlayoffs } from '#simulation/league/postseason/playoff-bracket';
import { seasonFormat } from '#simulation/league/season-format';
import { differentiationPolicy } from '#data/differentiation/policy';
import { freezeMomentum, gameMomentum } from '#server/baseball/league/analysis/momentum-history';
import type { PlayerMomentum } from '#models/exhibition';
import type { SimulationTuning } from '#simulation/models/tuning';
import { randomInt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { readTeamRoster } from '#server/baseball/league/repository';
import { freezeWorldTournamentClubs, readExhibitionSetup } from './world-teams.ts';
import { exhibitionFixture } from '#fixtures/exhibition';
import { advanceClubWorkload, type ClubGameRecord } from './tournament-workload.ts';
import { conflict } from '#server/application/management/errors';
import { adminGameModifiers } from '#server/baseball/simulation/games/admin-modifiers';
import type { ExhibitionFixture } from '#models/exhibition';

type TournamentState = 'waiting' | 'playing' | 'complete' | 'failed';

interface TournamentGame {
  nextPlayAt?: number;
  readonly fixture: PlayoffGame;
  readonly modifierFixture: ExhibitionFixture;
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
  database?: DatabaseSync,
) {
  let teams: BracketSize = defaultTeams;
  let clubs = generateTournamentClubs(seed, teams);
  let seeds = clubSeeds(clubs);
  const abort = new AbortController();
  const games = new Map<string, TournamentGame>();
  let state: TournamentState = 'waiting';
  let task: Promise<void> | undefined;
  let options: ReturnType<typeof eligibleTeams> = [];
  let selected: string[] = [];
  let worldClubsFrozen: ReturnType<typeof freezeWorldTournamentClubs> | undefined;
  let worldProfile: typeof currentSeasonEngine | undefined;

  function setup() {
    options = database ? eligibleTeams(database) : [];
    selected = options.length >= teams ? randomSelection(options, teams) : [];
    clubs = selected.length
      ? worldClubs(database!, selected)
      : generateTournamentClubs(seed, teams);
    seeds = clubSeeds(clubs);
  }
  setup();

  function project() {
    const played = Array.from(games.values(), (game) => ({
      ...game.fixture,
      status: gameScore(game),
    }));
    return projectPlayoffs(seeds, format, played);
  }

  function read() {
    return { state, teams, bracket: project().bracket, options, selected };
  }

  function setTeams(count: number) {
    if (state !== 'waiting' || !isBracketSize(count)) return undefined;
    teams = count;
    setup();
    return read();
  }

  function setSelection(ids: string[]) {
    if (
      state !== 'waiting' ||
      options.length < teams ||
      ids.length !== teams ||
      new Set(ids).size !== teams ||
      ids.some((id) => !options.some((option) => option.id === id))
    )
      return undefined;
    const nextClubs = worldClubs(database!, ids);
    selected = [...ids];
    clubs = nextClubs;
    seeds = clubSeeds(clubs);
    return read();
  }

  function reset() {
    if (state !== 'complete') return undefined;
    games.clear();
    worldClubsFrozen = undefined;
    worldProfile = undefined;
    state = 'waiting';
    setup();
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
      adminModifiers: adminGameModifiers(game.modifierFixture, game.events),
    };
  }

  function start() {
    if (state === 'waiting') {
      if (selected.length) {
        const available = eligibleTeams(database!);
        if (selected.some((id) => !available.some((team) => team.id === id)))
          conflict('A selected team can no longer field a lineup.');
        worldClubsFrozen = freezeWorldTournamentClubs(database!, selected, rules.designatedHitter);
        worldProfile = { ...currentSeasonEngine };
      }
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
      const slateGames = fixtures.map((fixture) =>
        openGame(fixture, games, clubs, worldClubsFrozen, worldProfile, database),
      );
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

  return { read, readGame, setTeams, setSelection, reset, start, close };
}

function eligibleTeams(database: DatabaseSync) {
  return readExhibitionSetup(database).teams.filter((team) => team.designatedHitter);
}

function randomSelection(options: ReturnType<typeof eligibleTeams>, count: number) {
  const pool = options.map(({ id }) => id);
  for (let index = 0; index < count; index++) {
    const other = index + randomInt(pool.length - index);
    [pool[index], pool[other]] = [pool[other], pool[index]];
  }
  return pool.slice(0, count);
}

function worldClubs(database: DatabaseSync, ids: readonly string[]): TournamentClub[] {
  return ids.map((id) => {
    const roster = readTeamRoster(database, id, true);
    if (!roster) conflict('A selected team is no longer available.');
    return roster;
  });
}

function openGame(
  fixture: PlayoffGame,
  games: Map<string, TournamentGame>,
  clubs: readonly TournamentClub[],
  worldClubsFrozen?: ReturnType<typeof freezeWorldTournamentClubs>,
  worldProfile?: typeof currentSeasonEngine,
  database?: DatabaseSync,
): TournamentGame {
  const profile = worldProfile ?? currentSeasonEngine;
  const tuning: SimulationTuning = leagueTuningProfiles[profile.tuningProfile];
  const enabled = Boolean(tuning.v3?.extendedQuirks?.momentum && tuning.differentiation?.quirks);
  const history = enabled ? tournamentMomentum(games) : {};
  function participant(teamId: string) {
    const world = worldClubsFrozen?.get(teamId);
    if (worldClubsFrozen && !world) throw new Error(`Missing frozen tournament team ${teamId}.`);
    const roster = world?.roster ?? clubs.find(({ team }) => team.id === teamId);
    if (!roster) throw new Error(`No exhibition roster for ${teamId}.`);
    const record = clubHistory(games, teamId);
    const advanced = advanceClubWorkload(
      {
        strategy: (world?.roster.team as { managerStrategy?: FrozenManagerStrategy } | undefined)
          ?.managerStrategy,
        lineupWorkload: world?.lineupWorkload,
        catcherGames: world?.catcherGames,
        rotationWorkload: world?.rotationWorkload,
        pitchGames: world?.pitchGames,
        injuredList: roster.injuredList,
      },
      record,
      [...roster.lineup, ...roster.bench, ...roster.rotation, ...roster.bullpen],
    );
    return {
      ...world,
      lineupWorkload: advanced.lineupWorkload,
      rotationWorkload: advanced.rotationWorkload,
      recentPitches: advanced.recentPitches,
      roster: {
        ...roster,
        ...(advanced.injuredList && { injuredList: advanced.injuredList }),
        team: advanced.strategy
          ? { ...roster.team, managerStrategy: advanced.strategy }
          : roster.team,
        lineup: freezeMomentum(roster.lineup, history),
        bench: freezeMomentum(roster.bench, history),
        rotation: freezeMomentum(roster.rotation, history),
        bullpen: freezeMomentum(roster.bullpen, history),
      },
      gameNumber: record.length + 1,
    };
  }

  const inputs = leagueGameInputs({
    away: participant(fixture.away.id),
    home: participant(fixture.home.id),
    seed: Math.floor(randomFor(seed, fixture.id)() * 2 ** 32),
    rules,
    phase: 'postseason',
    ...profile,
    ...(worldClubsFrozen && {
      lineupPolicy: tuning.lineup,
      utilityEnabled: Boolean(
        tuning.v3?.extendedQuirks?.superUtilityFieldingPenalty && tuning.differentiation?.quirks,
      ),
    }),
  });
  const fixtureWithPolicy = {
    ...inputs.fixture,
    ...(worldClubsFrozen && { park: inputs.fixture.park || exhibitionFixture.park }),
    ...((enabled || worldClubsFrozen) && {
      differentiation: tuning.differentiation,
      differentiationPolicy: {
        ...differentiationPolicy,
        newQuirks: tuning.v3?.newQuirks,
        doldrums: tuning.v3?.doldrums,
      },
    }),
  };
  const opening =
    database && !inputs.pregameForfeit
      ? freezeCivicSupport(database, fixtureWithPolicy, Date.now())
      : fixtureWithPolicy;
  const game = {
    fixture,
    modifierFixture: opening,
    playback: createPlayback({ ...inputs, fixture: opening, ...profile }),
    events: [],
  };
  games.set(fixture.id, game);
  return game;
}

function clubHistory(games: ReadonlyMap<string, TournamentGame>, teamId: string) {
  return [...games.values()].flatMap(({ fixture, playback }): ClubGameRecord[] => {
    const snapshot = playback.snapshot();
    const side =
      fixture.away.id === teamId ? 'away' : fixture.home.id === teamId ? 'home' : undefined;
    if (!side || snapshot.status !== 'final') return [];
    const club = snapshot[side] as { lineup: ClubGameRecord['lineup'] } & {
      managerStrategy?: FrozenManagerStrategy;
    };
    return [{ lineup: club.lineup, strategy: club.managerStrategy, result: snapshot.result, side }];
  });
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
  return tournamentGameScore(playback.snapshot());
}

export function tournamentGameScore(
  snapshot: Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>,
): LeagueGameScore {
  const score = snapshot.status === 'final' ? snapshot.result : snapshot.lineScore;
  const forfeitingSide =
    snapshot.status === 'final' ? snapshot.result.forfeit?.losingSide : undefined;
  const { inning, batting } = snapshot.position;
  return {
    state: snapshot.status === 'final' ? 'final' : 'live',
    inning,
    batting,
    ...(forfeitingSide && { forfeitingSide }),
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
