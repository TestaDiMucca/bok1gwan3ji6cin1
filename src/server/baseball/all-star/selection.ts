import type { AvailablePitcher, LineupPlayer, Position } from '#models/exhibition';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';

export interface AllStarCandidate {
  readonly id: string;
  readonly team?: string;
  readonly side: 0 | 1;
  readonly bat?: LineupPlayer;
  readonly arm?: AvailablePitcher;
  readonly batting: number | null;
  readonly fielding: number | null;
  readonly pitching: number | null;
  readonly outs: number;
  readonly available: boolean;
  readonly startReady?: boolean;
}

export interface AllStarCard {
  readonly field: Partial<Record<Position, string>>;
  readonly batters: string[];
  readonly pitchers: string[];
}

const field: readonly Exclude<Position, 'DH'>[] = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];

/** Match distinct people to both cards before filling reserve slots. */
export function selectAllStars(
  candidates: readonly AllStarCandidate[],
  dh: boolean,
  active = false,
  preferred: ReadonlySet<string> = new Set(),
): [AllStarCard, AllStarCard] {
  const cards = buildCards(candidates, dh, active, preferred, new Set());
  const needsPitchers = cards.some(
    (card) =>
      card.pitchers.length < 2 ||
      (active && candidates.find((p) => p.id === card.pitchers[0])?.startReady === false),
  );
  if (!needsPitchers) return cards;
  const protectedArms = reservePitchers(candidates, dh, active);
  const retry = buildCards(candidates, dh, active, preferred, protectedArms);
  return retry.every((card) => legalAllStarCard(card, dh)) ? retry : cards;
}

function buildCards(
  candidates: readonly AllStarCandidate[],
  dh: boolean,
  active: boolean,
  preferred: ReadonlySet<string>,
  protectedArms: ReadonlySet<string>,
): [AllStarCard, AllStarCard] {
  const cards: [AllStarCard, AllStarCard] = [
    { field: {}, batters: [], pitchers: [] },
    { field: {}, batters: [], pitchers: [] },
  ];
  const pool = candidates.filter((p) => !active || p.available);
  const positions: readonly Position[] = dh ? [...field, 'DH'] : field;
  const slots = positions.flatMap((position) =>
    ([0, 1] as const).map((side) => ({ position, side })),
  );
  const ranked = (side: number, role: 'batting' | 'pitching', position?: Position) =>
    pool
      .filter((p) =>
        role === 'pitching'
          ? p.arm && p.pitching !== null
          : p.bat &&
            !protectedArms.has(p.id) &&
            p.batting !== null &&
            (!position || canCover(p.bat, position)),
      )
      .sort(
        (a, b) =>
          Number(preferred.has(b.id)) - Number(preferred.has(a.id)) ||
          Number(b.side === side) - Number(a.side === side) ||
          (b[role] ?? 0) +
            (position && position !== 'DH' ? (b.fielding ?? 0) : 0) -
            ((a[role] ?? 0) + (position && position !== 'DH' ? (a.fielding ?? 0) : 0)) ||
          (role === 'pitching' ? b.outs - a.outs : 0) ||
          a.id.localeCompare(b.id),
      );
  const options = slots.map(({ side, position }) => ranked(side, 'batting', position));
  const owners = new Map<string, number>();
  const assigned = new Map<number, string>();
  function match(slot: number, seen: Set<string>, borrow: boolean): boolean {
    // Try free players before moving an existing assignment.
    for (const player of options[slot]) {
      if (!borrow && player.side !== slots[slot].side) continue;
      if (seen.has(player.id) || owners.has(player.id)) continue;
      owners.set(player.id, slot);
      assigned.set(slot, player.id);
      return true;
    }
    for (const player of options[slot]) {
      if (!borrow && player.side !== slots[slot].side) continue;
      if (seen.has(player.id)) continue;
      seen.add(player.id);
      const previous = owners.get(player.id);
      if (previous !== undefined && match(previous, seen, borrow)) {
        owners.set(player.id, slot);
        assigned.set(slot, player.id);
        return true;
      }
    }
    return false;
  }
  // Scarce positions get first choice of their eligible players.
  const order = slots
    .map((_, i) => i)
    .sort((a, b) => options[a].length - options[b].length || a - b);
  for (const slot of order) match(slot, new Set(), false);
  for (const slot of order) if (!assigned.has(slot)) match(slot, new Set(), true);
  for (const [index, id] of assigned) {
    const { side, position } = slots[index];
    cards[side].field[position] = id;
    cards[side].batters.push(id);
  }
  const used = new Set(owners.keys());
  for (const role of ['batting', 'pitching'] as const) {
    const limit = role === 'batting' ? 12 : 8;
    for (let round = 0; round < limit; round++)
      for (const side of [0, 1] as const) {
        const list = role === 'batting' ? cards[side].batters : cards[side].pitchers;
        if (list.length >= limit) continue;
        const choices = ranked(side, role).filter(({ id }) => !used.has(id));
        const player =
          active && role === 'pitching' && list.length === 0
            ? (choices.find((p) => p.startReady !== false) ?? choices[0])
            : choices[0];
        if (player) {
          list.push(player.id);
          used.add(player.id);
        }
      }
  }
  for (const card of cards)
    card.pitchers.sort((a, b) => {
      const left = candidates.find(({ id }) => id === a)!;
      const right = candidates.find(({ id }) => id === b)!;
      return (
        (active ? Number(right.startReady !== false) - Number(left.startReady !== false) : 0) ||
        (right.pitching ?? 0) - (left.pitching ?? 0) ||
        right.outs - left.outs ||
        a.localeCompare(b)
      );
    });
  return cards;
}

function reservePitchers(candidates: readonly AllStarCandidate[], dh: boolean, active: boolean) {
  const pool = candidates.filter((p) => !active || p.available);
  const arms = pool.filter((p) => p.arm && p.pitching !== null);
  const positions: readonly Position[] = dh ? [...field, 'DH'] : field;
  const depth = new Map(
    positions.map((position) => [
      position,
      pool.filter((p) => p.bat && p.batting !== null && canCover(p.bat, position)).length,
    ]),
  );
  const flexibility = (p: AllStarCandidate) =>
    p.bat
      ? Math.min(
          ...positions
            .filter((position) => canCover(p.bat!, position))
            .map((position) => depth.get(position) ?? 0),
          Infinity,
        )
      : Infinity;
  const flexibilityById = new Map(arms.map((p) => [p.id, flexibility(p)]));
  const ordered = [...arms].sort(
    (a, b) =>
      Number(Boolean(a.bat)) - Number(Boolean(b.bat)) ||
      (flexibilityById.get(b.id) === flexibilityById.get(a.id)
        ? 0
        : flexibilityById.get(b.id)! > flexibilityById.get(a.id)!
          ? 1
          : -1) ||
      (b.pitching ?? 0) - (a.pitching ?? 0) ||
      b.outs - a.outs ||
      a.id.localeCompare(b.id),
  );
  const reserved = new Set<string>();
  const counts = [0, 0];
  for (let round = 0; round < 2; round++) {
    for (const borrow of [false, true])
      for (const side of [0, 1] as const) {
        if (counts[side] > round) continue;
        const arm = ordered.find(
          (p) =>
            !reserved.has(p.id) &&
            (borrow || p.side === side) &&
            (round > 0 || !active || p.startReady !== false),
        );
        if (arm) {
          reserved.add(arm.id);
          counts[side]++;
        }
      }
  }
  return reserved;
}

export function legalAllStarCard(card: AllStarCard, dh: boolean): boolean {
  return (
    field.every((position) => Boolean(card.field[position])) &&
    (!dh || Boolean(card.field.DH)) &&
    card.pitchers.length >= 2
  );
}
