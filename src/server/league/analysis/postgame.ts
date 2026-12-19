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
import { cohesionRecoveryLimit } from '#data/cohesion/policy';
import { personalRecovery, managerQuirkForm } from '#simulation/differentiation/expanded-form';
import { randomFor } from '#helpers/generation/selection';
import { applyDowners } from '#simulation/differentiation/downer';
import { enforcedStrength } from '#simulation/differentiation/enforcer';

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
  const recoveryFor = cohesionRecoveryFor(frozen, input, side, result, played);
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
          recoveryFor(id),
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
      return [id, reviewPersonalRecovery(form, player, players, appeared, quirksEnabled, frozen)];
    }),
  );
  const expanded = frozen.tuning.v3?.newQuirks;
  if (
    played &&
    expanded &&
    frozen.fixture.differentiation?.quirks &&
    frozen.fixture.differentiation.modifiers
  )
    applyDowners(subjects, players, frozen.fixture.seed, expanded);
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

function reviewPersonalRecovery(
  form: import('#models/differentiation').SubjectForm,
  player: Player | undefined,
  players: readonly Player[],
  appeared: ReadonlySet<string>,
  enabled: boolean,
  frozen: FrozenGame,
) {
  const expanded = frozen.fixture.differentiationPolicy?.newQuirks ?? frozen.tuning.v3?.newQuirks;
  if (!player || !appeared.has(player.id) || !enabled || !expanded) return form;
  return personalRecovery(
    form,
    player,
    players.filter((p) => appeared.has(p.id)),
    frozen.fixture.seed,
    expanded,
  );
}

function cohesionRecoveryFor(
  frozen: FrozenGame,
  input: ClubAnalysis,
  side: BattingSide,
  result: GameResult,
  played: boolean,
) {
  if (
    !input.cohesion ||
    !played ||
    result.forfeit?.countsStats === false ||
    !frozen.fixture.differentiation?.modifiers ||
    !frozen.fixture.differentiation?.quirks
  )
    return () => 0;
  const appeared = recordedCohesionAppearances(side, frozen.fixture[side], result[side], result);
  return (id: string) => cohesionRecovery(input, id, appeared.has(id));
}

function cohesionRecovery(input: ClubAnalysis, id: string, enabled: boolean) {
  const frozen = input.cohesion;
  const fit = frozen?.individuals[id];
  if (!enabled || !frozen || !fit || !Number.isFinite(frozen.recoveryInnings)) return 0;
  return (
    Math.max(0, Math.min(cohesionRecoveryLimit, frozen.recoveryInnings)) *
    (fit.fit - fit.leadership)
  );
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
  if (managerMomentumEnabled(frozen) && manager?.managerId && subjects.team)
    subjects.team = managerQuirkForm(subjects.team, team.managerQuirks, streak);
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

function managerMomentumEnabled(frozen: FrozenGame) {
  return Boolean(
    frozen.tuning.v3?.newQuirks &&
    frozen.fixture.differentiation?.quirks &&
    frozen.fixture.differentiation.modifiers,
  );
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
    const added = expandedInjury(
      frozen,
      side,
      Boolean(result.managerEjections?.some((event) => event.side === side)),
      player,
      players,
      appeared,
      didAppear,
      !alreadyInjured.has(player.id) && !gamesOut && !extra,
      policy,
    );
    if (gamesOut || extra || added)
      injuries.push({ playerId: player.id, gamesOut: (gamesOut ?? extra ?? added)! });
  }
  return { recommendations, injuries, exposure };
}

function expandedInjury(
  frozen: FrozenGame,
  side: BattingSide,
  managerEjected: boolean,
  player: Player,
  players: readonly Player[],
  appeared: ReadonlySet<string>,
  didAppear: boolean,
  eligible: boolean,
  policy?: DifferentiationPolicy,
) {
  const tuning = frozen.fixture.differentiation?.quirks ? frozen.tuning.v3?.newQuirks : undefined;
  if (!tuning || !eligible || !policy) return undefined;
  const prank = Math.max(
    0,
    ...players
      .filter((p) => p.id !== player.id && appeared.has(p.id))
      .map((p) =>
        enforcedStrength(p, 'prankster', {
          managerQuirks: frozen.fixture[side].managerQuirks,
          managerAbsent: frozen.fixture[side].managerAbsent || managerEjected,
        }),
      ),
  );
  const risk =
    tuning.overexertionInjury * Number(didAppear) * quirkStrength(player, 'overexertion') +
    tuning.pranksterInjury * prank;
  const random = randomFor(frozen.fixture.seed, `${player.id}/expanded-injury`);
  if (!risk || random() >= Math.min(1, risk)) return undefined;
  return (
    policy.injuryGames[0] +
    Math.floor(random() * (policy.injuryGames[1] - policy.injuryGames[0] + 1))
  );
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

function recordedCohesionAppearances(
  side: BattingSide,
  team: ExhibitionTeam,
  box: TeamBoxScore,
  result: GameResult,
) {
  return new Set([
    ...team.lineup.map(({ id }) => id),
    ...box.batting
      .filter(({ atBats, walks }) => atBats + walks > 0)
      .map(({ playerId }) => playerId),
    ...(box.pitchingAppearances
      ?.filter(({ pitches }) => pitches > 0)
      .map(({ playerId }) => playerId) ?? []),
    ...(box.fielding?.filter(({ outs }) => outs > 0).map(({ playerId }) => playerId) ?? []),
    ...(result.runnerPlays
      ?.filter(({ batting }) => batting === side)
      .map(({ runnerId }) => runnerId) ?? []),
    ...(result.substitutions?.flatMap(({ changes }) =>
      changes.filter(({ team }) => team === side).map(({ incomingId }) => incomingId),
    ) ?? []),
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
