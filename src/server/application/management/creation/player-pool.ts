import type { DatabaseSync } from 'node:sqlite';
import type { CreationPlayer, CreationTeam } from '#models/league/creation';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import type { LeagueEcosystem } from '#models/league/ecosystem';
import type { Position } from '#models/exhibition';
import { battingValue, defenseValue } from '#simulation/decisions/managers/manager';
import {
  canCover,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';
import { pitchingStrength } from '#server/baseball/offseason/evaluation/valuation';

const available = `p.public_known=1 AND p.retired=0
  AND NOT EXISTS(SELECT 1 FROM player_memberships m WHERE m.player_id=p.id AND m.ended_at IS NULL)
  AND NOT EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=p.id AND c.status='active')
  AND NOT EXISTS(SELECT 1 FROM offseason_offers o WHERE o.player_id=p.id AND o.status='live')`;

interface PoolPlayer {
  id: string;
  role: unknown;
  revision: number;
  profile: LeagueBatter | LeaguePitcher;
}

export function setupPlayerAvailable(db: DatabaseSync, id: string): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM players p WHERE p.id=? AND ${available}`).get(id));
}

/** Select existing players for generated slots without reserving them in the world. */
export function fillSetupFromPool<T extends Pick<CreationTeam, 'players'>>(
  db: DatabaseSync,
  teams: readonly T[],
  excluded: ReadonlySet<string> = new Set(),
  ecosystem: LeagueEcosystem = 'men',
): Array<Omit<T, 'players'> & { players: CreationPlayer[] }> {
  const pool = db
    .prepare(
      `SELECT p.id,p.role,p.player,p.revision FROM players p
    WHERE ${available} AND EXISTS(SELECT 1 FROM player_ecosystems e WHERE e.player_id=p.id AND e.ecosystem=?) ORDER BY p.id`,
    )
    .all(ecosystem)
    .map((row) => ({
      id: String(row.id),
      role: row.role,
      revision: Number(row.revision),
      profile: JSON.parse(String(row.player)) as LeagueBatter | LeaguePitcher,
    }));
  const used = new Set(excluded);
  for (const team of teams)
    for (const player of team.players) if (player.kind === 'existing') used.add(player.playerId);
  const replacements = new Map<CreationPlayer, CreationPlayer>();
  // Fill starting cards across all clubs before using the pool for reserves.
  for (const priority of [0, 1, 2])
    for (const team of teams)
      for (const slot of team.players) {
        if (slot.kind !== 'generated' || setupPriority(slot) !== priority) continue;
        let best: PoolPlayer | undefined,
          bestScore = -Infinity;
        for (const candidate of pool) {
          if (used.has(candidate.id) || candidate.role !== slot.role) continue;
          if (!matchesGender(ecosystem, candidate, slot)) continue;
          const score = setupScore(candidate, slot);
          if (score !== undefined && score > bestScore) {
            best = candidate;
            bestScore = score;
          }
        }
        if (!best) continue;
        used.add(best.id);
        replacements.set(slot, {
          key: slot.key,
          role: slot.role,
          slot: slot.slot,
          kind: 'existing',
          playerId: best.id,
          revision: best.revision,
          name: best.profile.name,
        });
      }
  return teams.map((team) => ({
    ...team,
    players: team.players.map((slot) => replacements.get(slot) ?? slot),
  }));
}

function setupPriority(slot: Extract<CreationPlayer, { kind: 'generated' }>) {
  if (slot.slot > (slot.role === 'batter' ? 9 : 5)) return 2;
  return slot.role === 'batter' && slot.profile.position === 'DH' ? 1 : 0;
}

function setupScore(player: PoolPlayer, slot: Extract<CreationPlayer, { kind: 'generated' }>) {
  if (slot.role === 'pitcher')
    return pitchingStrength((player.profile as LeaguePitcher).pitchingProfile);
  const position = String(slot.profile.position ?? 'DH') as Position;
  const batter = player.profile as LeagueBatter;
  if (slot.slot <= 9 && batter.position !== position) return undefined;
  if (!canCover(withTrainedPositions(batter), position)) return undefined;
  return position === 'DH'
    ? battingValue(batter)
    : (battingValue(batter) + defenseValue(batter)) / 2;
}

function matchesGender(
  ecosystem: LeagueEcosystem,
  candidate: PoolPlayer,
  slot: Extract<CreationPlayer, { kind: 'generated' }>,
) {
  if (ecosystem === 'women') return candidate.profile.gender === 'F';
  if (ecosystem === 'open') return (candidate.profile.gender ?? 'M') === slot.profile.gender;
  return true;
}
