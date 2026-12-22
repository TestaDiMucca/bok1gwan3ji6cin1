import { emergencyCandidateValue } from '#simulation/decisions/managers/emergency-judgment';
import type { ExhibitionTeam } from '#models/exhibition';
import type { GamePitcher, LineupPlayer, Position } from '#models/exhibition';
import type { GameState } from '#simulation/rules/game-flow';
import { canCover } from './position-eligibility.ts';

const alignment = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'] as const;
/** Score lead that marks a game as a blowout when its rules omit a margin. */
export const defaultBlowoutMargin = 8;

export function canUseEmergencyPitcher(
  inning: number,
  regulation: number,
  lead: number,
  injured: boolean,
  margin = defaultBlowoutMargin,
) {
  return inning > regulation || Math.abs(lead) >= margin || injured;
}

export function regulationReached(
  { inning, batting, runs }: GameState,
  regulation: number,
  homeInningRuns = 0,
) {
  const official = Math.min(5, regulation);
  return (
    inning > official ||
    (inning === official &&
      batting === 'home' &&
      (runs.home > runs.away || (runs.home === runs.away && homeInningRuns > 0)))
  );
}

interface EmergencyContext {
  readonly lineup: readonly LineupPlayer[];
  readonly pitcher: GamePitcher;
  readonly pitcherSlot: number;
  readonly bench: readonly LineupPlayer[];
  readonly pitched: ReadonlySet<string>;
  readonly injured: boolean;
  readonly judgment?: {
    readonly team: ExhibitionTeam;
    readonly close: boolean;
    readonly seed: number;
  };
}

interface EmergencyPlan {
  readonly lineup: LineupPlayer[];
  readonly pitcher: LineupPlayer;
  readonly pitcherSlot: number;
  readonly cost: number;
}

export function emergencyLineup(
  context: EmergencyContext,
  trainedOnly = false,
): EmergencyPlan | undefined {
  const { lineup, pitcher, pitcherSlot, bench, pitched, injured } = context;
  const dhSlot = lineup.findIndex(({ position }) => position === 'DH');
  const candidates = [
    ...bench.map((player) => ({ player, slot: -1 })),
    ...lineup.map((player, slot) => ({ player, slot })),
  ];
  const incumbentBats = dhSlot < 0 || pitcherSlot >= 0;
  let best: EmergencyPlan | undefined;
  let bestRank = Infinity;

  function consider(
    player: LineupPlayer,
    slot: number,
    replacements: ReadonlyMap<number, LineupPlayer>,
  ) {
    const batting = lineup.map((batter, index) => replacements.get(index) ?? batter);
    if (slot >= 0) batting[slot] = { ...player, position: 'P', trainedPitcher: false };
    const choice = assignDefense(batting, slot >= 0 ? slot : dhSlot, trainedOnly);
    if (!choice || new Set(batting.map(({ id }) => id)).size !== 9) return;
    const rank = context.judgment ? emergencyRank(context, player, choice) : choice.cost;
    if (
      !best ||
      rank < bestRank ||
      (context.judgment && rank === bestRank && player.id < best.pitcher.id)
    ) {
      best = { ...choice, pitcher: player, pitcherSlot: slot };
      bestRank = rank;
    }
  }

  function considerCandidate({ player, slot }: { player: LineupPlayer; slot: number }) {
    if (!eligibleCandidate(player, pitched, trainedOnly)) return;
    if (slot < 0) {
      consider(player, pitcherSlot, new Map());
      return;
    }
    if (slot === (incumbentBats ? pitcherSlot : dhSlot)) {
      consider(player, slot, new Map());
      return;
    }

    const vacancy = incumbentBats ? pitcherSlot : dhSlot;
    if (!incumbentBats) consider(player, slot, new Map());
    for (const substitute of bench) consider(player, slot, new Map([[vacancy, substitute]]));
    if (incumbentBats && !injured && lineup[pitcherSlot]?.id === pitcher.id) {
      consider(
        player,
        slot,
        new Map([
          [
            pitcherSlot,
            { ...pitcher, position: 'P', trainedPitcher: pitcher.trainedPitcher ?? true },
          ],
        ]),
      );
    }
  }
  candidates.forEach(considerCandidate);
  return best;
}

function emergencyRank(
  context: EmergencyContext,
  player: LineupPlayer,
  choice: { lineup: LineupPlayer[]; cost: number },
) {
  const judgment = context.judgment!;
  const batting = (p: LineupPlayer) =>
    (p.battingProfile?.contact ?? 0) + (p.battingProfile?.power ?? 0);
  const lost = context.lineup.filter((p) => !choice.lineup.some(({ id }) => id === p.id));
  const gained = choice.lineup.filter((p) => !context.lineup.some(({ id }) => id === p.id));
  const battingCost =
    lost.reduce((sum, p) => sum + batting(p), 0) - gained.reduce((sum, p) => sum + batting(p), 0);
  const keyDefense = context.lineup.reduce((cost, fielder) => {
    if (!['C', 'SS', 'CF'].includes(fielder.position)) return cost;
    const replacement = choice.lineup.find(({ position }) => position === fielder.position);
    if (!replacement || replacement.id === fielder.id) return cost;
    const oldSkill = (fielder.fieldingProfile?.handling ?? 0) + (fielder.fieldingProfile?.arm ?? 0);
    const newSkill =
      (replacement.fieldingProfile?.handling ?? 0) + (replacement.fieldingProfile?.arm ?? 0);
    return cost + Math.max(0, oldSkill - newSkill) * (judgment.close ? 0.5 : 1.5);
  }, 0);
  const trained = player.twoWay?.role === 'pitcher' ? -100 : 0;
  return (
    choice.cost +
    battingCost * 2 +
    keyDefense +
    trained -
    emergencyCandidateValue(player, judgment.team, judgment.close, judgment.seed)
  );
}

function eligibleCandidate(
  player: LineupPlayer,
  pitched: ReadonlySet<string>,
  trainedOnly: boolean,
) {
  return (
    (!trainedOnly || player.twoWay?.role === 'pitcher') &&
    !player.trainedPitcher &&
    player.position !== 'P' &&
    !pitched.has(player.id)
  );
}

function assignmentCost(player: LineupPlayer, position: Position) {
  const trained = player.trainedPositions;
  if (
    player.position === position &&
    !player.unfamiliarPosition &&
    (!trained || canCover(player, position))
  )
    return 0;
  if (trained ? canCover(player, position) : player.secondaryPositions?.includes(position))
    return 4;
  return player.position === position ? 16 : 20;
}

export function assignDefense(lineup: LineupPlayer[], excluded: number, legalOnly = false) {
  if (lineup.length !== 9 || excluded < 0) return undefined;
  const slots = lineup.flatMap((_, slot) => (slot === excluded ? [] : [slot]));
  const memo = new Map<number, { cost: number; positions: readonly Position[] }>();
  function place(
    index: number,
    occupied: number,
  ): { cost: number; positions: readonly Position[] } {
    if (index === slots.length) return { cost: 0, positions: [] };
    const cached = memo.get(occupied);
    if (cached) return cached;
    const player = lineup[slots[index]];
    let best = { cost: Infinity, positions: [] as readonly Position[] };
    for (const [bit, position] of alignment.entries()) {
      if ((occupied & (1 << bit)) !== 0) continue;
      const next = place(index + 1, occupied | (1 << bit));
      const ownCost = assignmentCost(player, position);
      if (legalOnly && ownCost >= 16) continue;
      const cost = ownCost + next.cost;
      if (cost < best.cost) best = { cost, positions: [position, ...next.positions] };
    }
    memo.set(occupied, best);
    return best;
  }
  const best = place(0, 0);
  if (!Number.isFinite(best.cost)) return undefined;
  for (const [index, slot] of slots.entries()) {
    const player = lineup[slot];
    const position = best.positions[index];
    lineup[slot] = assignPosition(player, position);
  }
  return { lineup, cost: best.cost };
}

function assignPosition(player: LineupPlayer, position: Position): LineupPlayer {
  if (player.position === position) return player;
  const previous =
    !player.trainedPositions &&
    player.position !== 'P' &&
    player.position !== 'DH' &&
    !player.unfamiliarPosition
      ? player.position
      : undefined;
  return {
    ...player,
    position,
    unfamiliarPosition: assignmentCost(player, position) >= 16 || undefined,
    ...(previous && {
      secondaryPositions: [...new Set([...(player.secondaryPositions ?? []), previous])],
    }),
  };
}
