import { parkFielderPoint } from '#helpers/parks/geometry';
import type { ExhibitionTeam, FieldingPosition, ThrowingHand } from '#models/exhibition';
import type { DefensivePlan, FieldPoint } from '#models/game-result';
import type { FrozenParkContext } from '#models/park';
import type { GameState } from '#simulation/rules/game-flow';
import type { DefensiveAlignmentRule } from '#models/league/playing-rules';
import { fielderAt } from '#simulation/rules/assignments';
import { boundedRating } from '../pitch-contact/ratings.ts';

const positions = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'] as const;
const infield = ['1B', '2B', '3B', 'SS'] as const;
const outfield = ['LF', 'CF', 'RF'] as const;

function staffReadiness(defense: ExhibitionTeam) {
  const manager = defense.managerStrategy?.traits ?? defense.manager?.traits;
  const bench = defense.coaching?.bench;
  const advice =
    bench && bench.id !== defense.actingCoachId && bench.id !== defense.manager?.id
      ? bench.strategy.traits
      : undefined;
  const catcher = fielderAt(defense, 'C');
  // Cap combined advice so a single decision cannot benefit twice from staff traits.
  return boundedRating(
    (manager?.tactics ?? 0) * 0.5 +
      (advice?.tactics ?? 0) * (0.2 + 0.1 * boundedRating(manager?.staffManagement)) +
      (catcher?.traits?.reads ?? 0) * 0.2,
  );
}

function situation(state: GameState) {
  const opponent = state.batting === 'away' ? 'home' : 'away';
  const close = Math.abs(state.runs[state.batting] - state.runs[opponent]) <= 1;
  const late = state.inning >= 7;
  const protectingPlate = Boolean(
    state.bases[2] && state.outs < 2 && close && (late || state.outs === 1),
  );
  const guarding = late && close && state.outs === 2;
  const noDoubles = late && state.runs[opponent] > state.runs[state.batting] && !state.bases[2];
  const doublePlay = Boolean(
    state.bases[0] && state.outs < 2 && !state.bases[1] && !state.bases[2],
  );
  const alignment: DefensivePlan['alignment'] = protectingPlate
    ? 'infieldIn'
    : guarding
      ? 'guardLines'
      : noDoubles
        ? 'noDoubles'
        : doublePlay
          ? 'doublePlay'
          : 'shade';
  return { alignment, protectingPlate, guarding, noDoubles, doublePlay };
}

function positionFielders(
  starts: Record<FieldingPosition, FieldPoint>,
  choice: ReturnType<typeof situation>,
  shade: number,
  bunt: number,
  pivot: 'SS' | '2B',
  batterSpeed: number,
) {
  // Small shades preserve each infielder's side of second and the legal field boundary.
  for (const position of infield) {
    const start = starts[position];
    const rightSide = position === '1B' || position === '2B';
    const x = Math.max(-start.y, Math.min(start.y, start.x + shade));
    starts[position] = {
      x: rightSide ? Math.max(0.005, x) : Math.min(-0.005, x),
      y: start.y - (choice.protectingPlate ? 0.055 : 0),
    };
  }
  if (choice.alignment === 'doublePlay') {
    // The pivot shades toward second, leaving the opposite side open.
    const start = starts[pivot];
    starts[pivot] = { x: start.x * 0.94, y: start.y + 0.012 + 0.008 * Math.max(0, batterSpeed) };
  }
  if (choice.guarding) {
    starts['1B'] = { ...starts['1B'], x: starts['1B'].y * 0.95 };
    starts['3B'] = { ...starts['3B'], x: -starts['3B'].y * 0.95 };
  }
  if (bunt > 0) {
    for (const position of ['1B', '3B'] as const)
      starts[position] = { ...starts[position], y: starts[position].y - 0.045 * bunt };
  }
  if (choice.noDoubles) {
    for (const position of outfield) {
      const start = starts[position];
      starts[position] = { x: start.x * 1.025, y: start.y * 1.025 };
    }
  }
}

function pivotFielder(defense: ExhibitionTeam, left: number): 'SS' | '2B' {
  const readiness = (position: 'SS' | '2B') => {
    const player = fielderAt(defense, position);
    return (
      boundedRating(player?.traits?.reads) * 0.55 +
      boundedRating(player?.traits?.speed) * 0.25 +
      boundedRating(player?.fieldingProfile?.handling) * 0.2
    );
  };
  const short = readiness('SS') + (left - 0.5) * 0.35;
  return short >= readiness('2B') ? 'SS' : '2B';
}

/** Select one legal plan before the pitch. A visible show can bring the corners in. */
export function defensivePlan(
  state: GameState,
  defense: ExhibitionTeam,
  hand: ThrowingHand,
  showLeadMs: number,
  park?: FrozenParkContext,
  tendency?: { readonly left: number; readonly bunt: number; readonly show?: number },
  runnerSpeed = 0,
  delivery = 0,
  batterSpeed = 0,
  showReactionMs = 1,
  runnerTendency = 0.008,
  limits: DefensiveAlignmentRule = 'small-shifts',
): DefensivePlan {
  const starts = Object.fromEntries(
    positions.map((position) => [position, parkFielderPoint(position, park)]),
  ) as Record<FieldingPosition, FieldPoint>;
  if (limits === 'standard')
    return { alignment: 'normal', starts, coverage: { 1: '1B', 2: 'SS', 3: '3B', 4: 'C' } };
  const readiness = staffReadiness(defense);
  const choice = situation(state);
  const left = tendency?.left ?? (hand === 'right' ? 0.58 : 0.42);
  const pivot = pivotFielder(defense, left);
  const shade = 0.11 * (0.5 - left) * (1 + readiness * 0.35);
  positionFielders(
    starts,
    choice,
    shade,
    (tendency?.bunt ?? 0) + (tendency?.show ?? 0) * 0.35 > 0.12
      ? 1
      : Math.min(1, Math.max(0, showLeadMs) / Math.max(1, showReactionMs)),
    pivot,
    boundedRating(batterSpeed),
  );
  if (
    state.bases[0] &&
    runnerSpeed - delivery + readiness * 0.15 + Math.min(0.15, Math.max(0, runnerTendency)) > -0.25
  )
    starts['1B'] = { x: 0.25, y: Math.min(starts['1B'].y, 0.27) };
  for (const position of infield) {
    const point = starts[position];
    const x = Math.max(-point.y, Math.min(point.y, point.x));
    starts[position] = { ...point, x };
  }
  return {
    alignment: choice.alignment,
    starts,
    coverage: { 1: '1B', 2: pivot, 3: '3B', 4: 'C' },
  };
}
