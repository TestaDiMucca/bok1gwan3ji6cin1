import type { LineupPlayer, Position } from '#models/exhibition';
import type { SubstitutionPolicy } from '#simulation/models/manager-policy';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';

interface BenchContext {
  readonly lineup: readonly LineupPlayer[];
  readonly bench: readonly LineupPlayer[];
}

const premiumPositions = ['C', 'SS', 'CF'] as const;

// Follow trained fielders from a vacant position to their current assignments
// until an unused player can fill the last vacancy. The DH stays intact.
export function hasSpareCoverage({ lineup, bench }: BenchContext, position: Position): boolean {
  const reachable = new Set([position]);
  for (const vacancy of reachable) {
    if (bench.some((player) => canCover(player, vacancy))) return true;
    for (const player of lineup) {
      const assignment = player.position;
      if (assignment !== 'P' && assignment !== 'DH' && canCover(player, vacancy))
        reachable.add(assignment);
    }
  }
  return false;
}

export function bestDepthReplacement(
  context: BenchContext,
  slot: number,
  value: (player: LineupPlayer) => number,
  policy: SubstitutionPolicy,
) {
  const outgoing = context.lineup[slot];
  const position = outgoing.position === 'P' ? 'DH' : outgoing.position;
  const candidates = context.bench.filter((player) => canCover(player, position));
  if (!candidates.length) return undefined;
  const protectedRoles = premiumPositions.filter(
    (role) => role !== position && hasSpareCoverage(context, role),
  );
  const outgoingValue = value(outgoing);
  let best: { player: LineupPlayer; gain: number } | undefined;
  for (const player of candidates) {
    const lost = lostCoverage(context, slot, player, position, protectedRoles);
    if (lost.includes('C')) continue;
    const gain = value(player) - outgoingValue - lost.length * policy.scarceCoverage;
    if (!best || gain > best.gain) best = { player, gain };
  }
  return best;
}

function lostCoverage(
  before: BenchContext,
  slot: number,
  player: LineupPlayer,
  position: Position,
  protectedRoles: readonly (typeof premiumPositions)[number][],
) {
  if (!protectedRoles.length) return [];
  const after = {
    lineup: before.lineup.map((fielder, index) =>
      index === slot ? { ...player, position } : fielder,
    ),
    bench: before.bench.filter(({ id }) => id !== player.id),
  };
  const catchers = { ...after, lineup: after.lineup.filter(({ id }) => id !== player.id) };
  return protectedRoles.filter((role) => !hasSpareCoverage(role === 'C' ? catchers : after, role));
}
