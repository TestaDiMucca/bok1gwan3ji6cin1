import type { LineupPlayer } from '#models/exhibition';
import { randomFor } from '#helpers/generation/selection';
import {
  canCover,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';

export interface SimulatorRosterPlayer {
  readonly id: string;
  readonly role: 'batter' | 'pitcher';
  readonly profile: LineupPlayer;
}

export interface SimulatorTeamRoster {
  readonly teamId: string;
  readonly players: readonly SimulatorRosterPlayer[];
}

/** Assign whole-player contract counts so the weighted league average stays near the input. */
export function fixedRosterAssignments(
  teams: readonly SimulatorTeamRoster[],
  fixedPercentage: number,
  seed: number,
) {
  const rosterSize = teams.reduce((sum, team) => sum + team.players.length, 0);
  const fixedCount = Math.round((rosterSize * fixedPercentage) / 100);
  const counts = allocateCounts(
    fixedCount,
    teams.map(({ teamId, players }) => ({ key: teamId, weight: players.length })),
    seed,
    'clubs',
  );

  return teams.map((team) => {
    const fixedForTeam = counts.get(team.teamId) ?? 0;
    const fixedIds = new Set<string>();
    const anchors = rosterAnchors(team.players, seed, team.teamId);
    anchors.slice(0, fixedForTeam).forEach(({ id }) => fixedIds.add(id));
    const mobileCount = team.players.length - fixedForTeam;
    const candidates = team.players.filter(({ id }) => !fixedIds.has(id));
    const mobileCounts = mobileRoleCounts(candidates, mobileCount, seed, team.teamId);
    const mobileIds = new Set<string>();
    for (const role of ['batter', 'pitcher'] as const) {
      const rolePlayers = shuffled(
        candidates.filter((player) => player.role === role),
        seed,
        `${team.teamId}/${role}`,
      );
      rolePlayers.slice(0, mobileCounts.get(role) ?? 0).forEach(({ id }) => mobileIds.add(id));
    }
    return {
      teamId: team.teamId,
      fixedPlayerIds: team.players.filter(({ id }) => !mobileIds.has(id)).map(({ id }) => id),
    };
  });
}

function mobileRoleCounts(
  players: readonly SimulatorRosterPlayer[],
  count: number,
  seed: number,
  teamId: string,
) {
  const roles = (['batter', 'pitcher'] as const)
    .map((role) => ({ key: role, weight: players.filter((player) => player.role === role).length }))
    .filter(({ weight }) => weight > 0);
  const allocation = allocateCounts(count, roles, seed, `${teamId}/roles`);
  if (count >= 2 && roles.length === 2) {
    const batterCount = allocation.get('batter') ?? 0;
    const pitcherCount = allocation.get('pitcher') ?? 0;
    if (batterCount === 0 && pitcherCount > 1) {
      allocation.set('batter', 1);
      allocation.set('pitcher', pitcherCount - 1);
    } else if (pitcherCount === 0 && batterCount > 1) {
      allocation.set('pitcher', 1);
      allocation.set('batter', batterCount - 1);
    }
  }
  return allocation;
}

function rosterAnchors(players: readonly SimulatorRosterPlayer[], seed: number, teamId: string) {
  const catcher = shuffled(
    players.filter(
      ({ role, profile }) => role === 'batter' && canCover(withTrainedPositions(profile), 'C'),
    ),
    seed,
    `${teamId}/catcher-anchor`,
  )[0];
  const pitcher = shuffled(
    players.filter(({ role }) => role === 'pitcher'),
    seed,
    `${teamId}/pitcher-anchor`,
  )[0];
  return [catcher, pitcher].filter(
    (player): player is SimulatorRosterPlayer => player !== undefined,
  );
}

function allocateCounts(
  total: number,
  groups: readonly { readonly key: string; readonly weight: number }[],
  seed: number,
  randomKey: string,
) {
  const weightTotal = groups.reduce((sum, group) => sum + group.weight, 0);
  const result = new Map(groups.map(({ key }) => [key, 0]));
  if (!total || !weightTotal) return result;

  const draw = randomFor(seed, `simulator/fixed-roster/${randomKey}`);
  const rows = groups.map(({ key, weight }) => {
    const exact = (total * weight) / weightTotal;
    const count = Math.floor(exact);
    return { key, count, remainder: exact - count, tie: draw() };
  });
  const extras = total - rows.reduce((sum, row) => sum + row.count, 0);
  rows
    .sort((a, b) => b.remainder - a.remainder || a.tie - b.tie || a.key.localeCompare(b.key))
    .slice(0, extras)
    .forEach(({ key }) => result.set(key, (result.get(key) ?? 0) + 1));
  rows.forEach(({ key, count }) => result.set(key, (result.get(key) ?? 0) + count));
  return result;
}

function shuffled<T extends { readonly id: string }>(
  values: readonly T[],
  seed: number,
  key: string,
) {
  const result = [...values].sort((a, b) => a.id.localeCompare(b.id));
  const draw = randomFor(seed, `simulator/fixed-roster/${key}`);
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(draw() * (index + 1));
    [result[index], result[other]] = [result[other]!, result[index]!];
  }
  return result;
}
