import type { DatabaseSync } from 'node:sqlite';
import type { FarmMoveInput } from '#models/farms';
import type { ClubInjury, LeagueBatter, LeaguePitcher } from '#models/league/league';
import { readTeamRoster } from '#server/baseball/league/repository';
import { unavailableClubPlayers } from '#server/baseball/discipline/unavailable';
import { startingCard } from '#server/baseball/league/game/starting-card';
import { StartingCardUnavailable } from '#errors/custom-errors';
import { assignmentGameContext } from './game-context.ts';

type Move = Pick<FarmMoveInput, 'playerId' | 'fromTeamId' | 'toTeamId' | 'slot'>;
const fieldPositions = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
type Roster = NonNullable<ReturnType<typeof readTeamRoster>>;
interface Person {
  role: string;
  profile: LeagueBatter | LeaguePitcher;
}

/** Inspect the proposed assignments without mutating memberships or physical history. */
export function farmRosterMoveProblem(
  db: DatabaseSync,
  moves: readonly Move[],
  now = Date.now(),
): string | null {
  const ids = [...new Set(moves.flatMap((move) => [move.fromTeamId, move.toTeamId]))];
  const rosters = new Map(ids.map((id) => [id, readTeamRoster(db, id)]));
  const injuries = ids.flatMap((id) => unavailableClubPlayers(db, id));
  const contexts = new Map(ids.map((id) => [id, assignmentGameContext(db, id, now)]));
  const profiles = new Map<string, Person>(
    moves.map(({ playerId }) => {
      const row = db.prepare('SELECT role,player FROM players WHERE id=?').get(playerId)!;
      return [playerId, { role: String(row.role), profile: JSON.parse(String(row.player)) }];
    }),
  );
  for (const id of ids) {
    if (
      db
        .prepare(
          "SELECT 1 FROM club_farm_links WHERE farm_team_id=? AND kind='automatic' AND active=0",
        )
        .get(id)
    )
      continue;
    const roster = rosters.get(id);
    if (!roster) return 'A club is no longer available.';
    const next = projectedRoster(roster, moves, profiles, injuries);
    const context = contexts.get(id)!;
    const healthy = new Set(next.injuredList.map(({ id }) => id));
    const staff = [...next.rotation, ...next.bullpen].filter((player) => !healthy.has(player.id));
    const rested = staff.some(({ id: playerId }) => {
      const source = moves.find((move) => move.playerId === playerId)?.fromTeamId ?? id;
      return contexts.get(source)!.rested(playerId);
    });
    if (!rested) return 'The move would leave a club without a rested available pitcher.';
    try {
      const card = startingCard(next, 0, context.dh, context.recent, context.workload);
      if (
        card.lineup.length !== 9 ||
        !fieldPositions.every((position) =>
          card.lineup.some((player) => player.position === position),
        )
      )
        return 'The move would leave a club without legal defensive coverage.';
    } catch (error) {
      if (!(error instanceof StartingCardUnavailable)) throw error;
      return 'The move would leave a club without a healthy starting lineup or pitcher.';
    }
  }
  return null;
}

function projectedRoster(
  roster: Roster,
  moves: readonly Move[],
  profiles: ReadonlyMap<string, Person>,
  injuries: ClubInjury[],
) {
  const id = roster.team.id;
  const leaving = new Set(
    moves.filter((move) => move.fromTeamId === id).map((move) => move.playerId),
  );
  const next = {
    ...roster,
    lineup: roster.lineup.filter((player) => !leaving.has(player.id)),
    bench: roster.bench.filter((player) => !leaving.has(player.id)),
    rotation: roster.rotation.filter((player) => !leaving.has(player.id)),
    bullpen: roster.bullpen.filter((player) => !leaving.has(player.id)),
    injuredList: injuries,
  };
  for (const move of moves.filter((move) => move.toTeamId === id)) {
    const person = profiles.get(move.playerId)!;
    if (person.role === 'batter')
      (move.slot <= 9 ? next.lineup : next.bench).push(person.profile as LeagueBatter);
    else (move.slot <= 5 ? next.rotation : next.bullpen).push(person.profile as LeaguePitcher);
  }
  return next;
}
