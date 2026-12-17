import type { FrozenGame } from '#server/games/playback';
import type { BattingSide, GameResult, TeamBoxScore } from '#models/game-result';
import type { ExhibitionTeam, Player } from '#models/exhibition';
import type { DifferentiationPolicy } from '#models/differentiation';
import type { WriteStatement } from '#server/storage/write-queue';
import { simulatedInjuryWrite } from '#server/league/workload/injured-list';
import {
  postgameForm,
  postgameQuirkForm,
  workloadInjury,
} from '#simulation/differentiation/review';
import { partyInjury } from '#simulation/differentiation/extended/extended-quirks';
import { quirkStrength } from '#simulation/differentiation/quirks';
import { recoverCold } from '#simulation/differentiation/composure';
import { clubPlayers, type ClubAnalysis } from './pregame.ts';
import { managerStreakForm } from '#simulation/differentiation/manager-form';

interface Exposure {
  readonly pitches: number;
  readonly appeared: boolean;
}
interface ReviewInjury {
  readonly playerId: string;
  readonly gamesOut: number;
}

export function postgameReviewWrites(
  gameId: string,
  frozen: FrozenGame,
  result: GameResult,
): WriteStatement[] {
  if (!frozen.analysis) return [];
  return (['away', 'home'] as const).flatMap((side) => reviewClub(gameId, side, frozen, result));
}

function reviewClub(
  gameId: string,
  side: BattingSide,
  frozen: FrozenGame,
  result: GameResult,
): WriteStatement[] {
  const input = frozen.analysis![side];
  const team = frozen.fixture[side];
  const box = result[side];
  const players = clubPlayers(team);
  const played = wasPlayed(result);
  const appeared = clubAppearances(team.lineup, box, played);
  const innings = played ? playedInnings(result) : 0;
  const opponentRuns = result[side === 'away' ? 'home' : 'away'].runs;
  const won = played && !result.forfeit && box.runs > opponentRuns;
  const managerLeadership = team.managerStrategy?.policy.game?.leadershipRecovery ?? 0;
  const losingRecord = afterGameLosingRecord(team.record, box.runs, opponentRuns, played);
  const extended = frozen.fixture.differentiation?.quirks
    ? frozen.tuning.v3?.extendedQuirks
    : undefined;
  const subjects = Object.fromEntries(
    Object.entries(input.subjects).map(([id, state]) => {
      const player = players.find((candidate) => candidate.id === id);
      const progressed = recoverCold(
        postgameForm(
          state,
          innings,
          appeared.has(id),
          Math.max(
            0,
            Math.min(
              1,
              teammateLeadership(players, appeared, id, Boolean(extended && won)) +
                (id === 'team' ? 0 : managerLeadership),
            ),
          ),
        ),
        player,
        frozen.fixture.seed,
        played && frozen.fixture.differentiation?.modifiers
          ? frozen.tuning.v3?.composure
          : undefined,
      );
      const policy = frozen.fixture.differentiationPolicy;
      const quirksEnabled =
        played &&
        Boolean(frozen.fixture.differentiation?.modifiers) &&
        Boolean(frozen.fixture.differentiation?.quirks);
      const form =
        player && policy && quirksEnabled
          ? postgameQuirkForm(progressed, player, frozen.fixture.seed, policy, {
              played,
              appeared: appeared.has(id),
              losingRecord,
              leagueClass: team.classification,
            })
          : progressed;
      return [id, form];
    }),
  );
  const teamStreak = reviewManagerStreak(
    gameId,
    frozen,
    result,
    side,
    input,
    subjects,
    played,
    won,
  );
  const workload = reviewWorkload(players, input, frozen, result, side, appeared, won);
  const review: ClubAnalysis & {
    exposure: typeof workload.exposure;
    injuries: typeof workload.injuries;
  } = {
    ...input,
    subjects,
    teamStreak,
    recommendations: workload.recommendations,
    exposure: workload.exposure,
    injuries: workload.injuries,
    pepTalkCooldown: Math.max(0, input.pepTalkCooldown - innings),
  };
  return [
    {
      sql: `INSERT INTO game_club_reviews(game_id,club_id,season_id,review) VALUES(?,?,?,?)
    ON CONFLICT(game_id,club_id) DO NOTHING`,
      values: [gameId, team.id, input.seasonId, JSON.stringify(review)],
    },
    ...(played
      ? Object.entries(input.callupForms ?? {}).map(([id, form]) => ({
          sql: 'DELETE FROM manager_callup_forms WHERE player_id=? AND team_id=? AND operation_key=?',
          values: [id, team.id, form.key],
        }))
      : []),
    ...workload.injuries.map(({ playerId, gamesOut }) =>
      simulatedInjuryWrite(gameId, {
        side,
        playerId,
        gamesOut,
        inning: Math.max(1, Math.ceil(innings)),
        sequence: 0,
        batting: side,
        afterPlateAppearances: result.plays.length,
        role: workload.exposure[playerId].pitches > 0 ? 'pitcher' : 'fielder',
      }),
    ),
  ];
}

function reviewManagerStreak(
  gameId: string,
  frozen: FrozenGame,
  result: GameResult,
  side: BattingSide,
  input: ClubAnalysis,
  subjects: Record<string, import('#models/differentiation').SubjectForm>,
  played: boolean,
  won: boolean,
) {
  const team = frozen.fixture[side];
  const opponent = result[side === 'away' ? 'home' : 'away'];
  if (!played || result.forfeit || result[side].runs === opponent.runs) return input.teamStreak;
  const streak = {
    winning: won,
    games: input.teamStreak?.winning === won ? input.teamStreak.games + 1 : 1,
  };
  const manager = team.managerStrategy;
  const tuning = manager?.policy.tuning.form;
  if (frozen.fixture.differentiation?.modifiers && manager?.managerId && tuning && subjects.team)
    subjects.team = managerStreakForm(
      subjects.team,
      manager.traits,
      streak,
      team.classification,
      frozen.fixture.seed,
      `${team.id}/${gameId}/manager-streak`,
      tuning,
    );
  return streak;
}

function afterGameLosingRecord(
  record: ExhibitionTeam['record'],
  runs: number,
  opponentRuns: number,
  played: boolean,
) {
  if (!record || !played) return false;
  return record.wins + Number(runs > opponentRuns) < record.losses + Number(runs < opponentRuns);
}

function reviewWorkload(
  players: readonly Player[],
  input: ClubAnalysis,
  frozen: FrozenGame,
  result: GameResult,
  side: BattingSide,
  appeared: ReadonlySet<string>,
  won: boolean,
) {
  const recommendations: string[] = [];
  const injuries: ReviewInjury[] = [];
  const exposure: Record<string, Exposure> = {};
  const starters = new Set(frozen.fixture[side].lineup.map(({ id }) => id));
  const pitching = new Map(
    result[side].pitchingAppearances?.map((line) => [line.playerId, line.pitches]),
  );
  const alreadyInjured = new Set(result.injuries?.map(({ playerId }) => playerId));
  const { policy, restStarts, restPitches } = workloadThresholds(frozen);
  for (const player of players) {
    const pitches = pitching.get(player.id) ?? 0;
    const didAppear = appeared.has(player.id);
    const starts = (input.starts[player.id] ?? 0) + Number(starters.has(player.id) && didAppear);
    exposure[player.id] = { pitches, appeared: didAppear };
    if (didAppear && (pitches >= restPitches || starts >= restStarts - 1))
      recommendations.push(player.id);
    const gamesOut = evaluateInjury(
      frozen,
      player,
      pitches,
      starts,
      didAppear,
      alreadyInjured,
      policy,
    );
    const extra = reviewPartyInjury(
      frozen,
      player,
      didAppear,
      won,
      alreadyInjured.has(player.id) || Boolean(gamesOut),
      policy,
    );
    if (gamesOut || extra) injuries.push({ playerId: player.id, gamesOut: (gamesOut ?? extra)! });
  }
  return { recommendations, injuries, exposure };
}

function reviewPartyInjury(
  frozen: FrozenGame,
  player: Player,
  appeared: boolean,
  won: boolean,
  injured: boolean,
  policy?: DifferentiationPolicy,
) {
  const tuning = frozen.tuning.v3?.extendedQuirks;
  if (!appeared || !policy || !frozen.fixture.differentiation?.quirks || !tuning) return undefined;
  return partyInjury(frozen.fixture.seed, player, won, injured, tuning, policy.injuryGames);
}

function workloadThresholds(frozen: FrozenGame) {
  const policy = frozen.fixture.differentiationPolicy;
  return {
    policy,
    restStarts:
      frozen.tuning.lineup?.rest.consecutiveStarts ?? policy?.workloadStartThreshold ?? Infinity,
    restPitches: policy?.workloadPitchThreshold ?? Infinity,
  };
}

function evaluateInjury(
  frozen: FrozenGame,
  player: Player,
  pitches: number,
  starts: number,
  didAppear: boolean,
  alreadyInjured: ReadonlySet<string>,
  policy?: DifferentiationPolicy,
) {
  if (!policy || !frozen.fixture.differentiation?.modifiers || !didAppear) return undefined;
  const recent =
    'recentPitches' in player && typeof player.recentPitches === 'number'
      ? Math.max(0, player.recentPitches)
      : 0;
  return workloadInjury(
    frozen.fixture.seed,
    player,
    // Pitch exposure is charged by the per-pitch hazard; consecutive field starts remain eligible.
    frozen.tuning.staff?.fatigueConsequences ? 0 : pitches + recent,
    starts,
    alreadyInjured.has(player.id),
    policy,
  );
}

export function wasPlayed(result: GameResult) {
  return (
    result.forfeit?.stage !== 'pregame' &&
    (result.plays.length > 0 ||
      result.away.pitching.pitches + result.home.pitching.pitches > 0 ||
      Boolean(result.runnerPlays?.length))
  );
}

/** Line-score arrays are preallocated; null entries are unplayed halves. */
export function playedInnings(result: GameResult): number {
  return (playedHalves(result.away, result.home) + playedHalves(result.home, result.away)) / 2;
}

function playedHalves(offense: TeamBoxScore, defense: TeamBoxScore) {
  return Math.max(
    offense.innings.filter((runs) => runs !== null).length,
    Math.ceil(defense.pitching.outs / 3),
    Number(defense.pitching.pitches > 0),
  );
}

export function clubAppearances(
  lineup: readonly Pick<Player, 'id'>[],
  box: TeamBoxScore,
  played: boolean,
): ReadonlySet<string> {
  if (!played) return new Set();
  return new Set([
    ...lineup.map(({ id }) => id),
    ...box.batting.filter((line) => line.atBats + line.walks > 0).map(({ playerId }) => playerId),
    ...(box.battingOrder?.map(({ playerId }) => playerId) ?? []),
    ...(box.pitchingAppearances
      ?.filter(({ pitches }) => pitches > 0)
      .map(({ playerId }) => playerId) ?? []),
    ...(box.fielding?.filter(({ outs }) => outs > 0).map(({ playerId }) => playerId) ?? []),
  ]);
}

function teammateLeadership(
  players: readonly Player[],
  appeared: ReadonlySet<string>,
  id: string,
  partyWin = false,
) {
  if (id === 'team') return 0;
  return Math.max(
    0,
    ...players
      .filter((player) => player.id !== id && appeared.has(player.id))
      .map((player) =>
        Math.max(
          quirkStrength(player, 'leader'),
          partyWin ? quirkStrength(player, 'lifeOfParty') : 0,
        ),
      ),
  );
}
