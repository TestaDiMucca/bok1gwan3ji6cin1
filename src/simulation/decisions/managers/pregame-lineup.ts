import type {
  ExhibitionTeam,
  LineupPlayer,
  OpeningLineupChange,
  Position,
  ThrowingHand,
} from '#models/exhibition';
import type { GamePhase } from '#models/league/league';
import type {
  LineupPolicy,
  LineupWorkload,
  RecentLineupWorkload,
} from '#simulation/models/lineup-policy';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';
import { battingHand } from '#simulation/decisions/pitch-contact/plate-pitch-v3';
import { hasSpareCoverage } from './bench-depth.ts';
import { managerLineupPolicy } from '#simulation/decisions/managers/personalities/policy';
import { randomFor } from '#helpers/generation/selection';
import { quirkStrength } from '#simulation/differentiation/quirks';

export interface PregameContext {
  readonly opposingHand: ThrowingHand;
  readonly phase: GamePhase;
  readonly policy: LineupPolicy;
  readonly seed?: number;
  readonly workload?: LineupWorkload;
}

interface RatedBatter {
  readonly onBase: number;
  readonly slugging: number;
}

type Lineup = readonly LineupPlayer[];

interface Adjustment {
  readonly lineup: Lineup;
  readonly bench: Lineup;
  readonly change: OpeningLineupChange;
  readonly extraChanges?: readonly OpeningLineupChange[];
}

export function experimentalPositionChange(
  team: ExhibitionTeam,
  seed: number | undefined,
  chance: number,
): { readonly lineup: Lineup; readonly changes: readonly OpeningLineupChange[] } | undefined {
  if (
    seed === undefined ||
    (team.classification !== 'moon' && team.classification !== 'earth') ||
    chance <= 0
  )
    return undefined;
  const candidates = [...team.lineup].sort((a, b) => a.id.localeCompare(b.id));
  for (const experimental of candidates) {
    const strength = quirkStrength(experimental, 'experimental');
    if (!strength) continue;
    if (randomFor(seed, `${experimental.id}/experimental-position-v1`)() >= chance * strength)
      continue;
    if (experimental.position === 'DH' || experimental.position === 'P') continue;
    const originalPosition = experimental.position;
    const alternatives = candidates.filter(
      (other) =>
        other.id !== experimental.id &&
        other.position !== 'DH' &&
        other.position !== 'P' &&
        !canCover(experimental, other.position) &&
        canCover(other, originalPosition),
    );
    if (!alternatives.length) continue;
    const random = randomFor(seed, `${experimental.id}/experimental-target-v1`);
    const replacement = alternatives[Math.floor(random() * alternatives.length)];
    const lineup = team.lineup.map((player) =>
      player.id === experimental.id
        ? { ...player, position: replacement.position, unfamiliarPosition: true }
        : player.id === replacement.id
          ? { ...player, position: originalPosition, unfamiliarPosition: undefined }
          : player,
    );
    return {
      lineup,
      changes: [
        {
          reason: 'experimental',
          player: identity(experimental),
          replaces: identity(replacement),
          position: replacement.position,
        },
      ],
    };
  }
  return undefined;
}

const onBaseWeights = [0.9, 0.7, 0.53, 0.35, 0.27, 0.37, 0.47, 0.51, 0.56];

export function choosePregameLineup(
  team: ExhibitionTeam,
  context: PregameContext,
): Adjustment | undefined {
  context = {
    ...context,
    policy: managerLineupPolicy(context.policy, team.managerQuirks, team.managerPersonalityPolicy),
  };
  const { lineup } = team;
  const bench = team.available?.bench ?? [];
  const { policy, phase, workload } = context;
  const postseason = phase === 'postseason' ? policy.postseasonMultiplier : 1;
  const score = (player: LineupPlayer) => projectedBatting(player, policy, workload);
  const rest = chooseRest(lineup, bench, context, score, postseason);
  if (rest) return secondRest(rest, context, score, postseason);
  return (
    choosePerformance(lineup, bench, context, score, postseason) ??
    chooseMatchup(lineup, bench, context, score, postseason) ??
    chooseDhRotation(lineup, bench, context, score, postseason) ??
    chooseOrder(lineup, bench, score, policy.orderThreshold * postseason)
  );
}

function projectedBatting(
  player: LineupPlayer,
  policy: LineupPolicy,
  workload?: LineupWorkload,
): RatedBatter {
  const { onBase, slugging } = battingProjection(player);
  const season = workload?.seasonBatting.get(player.id);
  if (
    !season ||
    season.plateAppearances < policy.minimumSeasonPA ||
    !Number.isFinite(season.onBase) ||
    !Number.isFinite(season.slugging)
  ) {
    return { onBase, slugging };
  }
  const weight =
    (policy.maximumSeasonWeight * season.plateAppearances) /
    (season.plateAppearances + policy.minimumSeasonPA);
  return {
    onBase: onBase + (season.onBase - onBase) * weight,
    slugging: slugging + (season.slugging - slugging) * weight,
  };
}

function playerValue(player: LineupPlayer, position: Position, batting: RatedBatter) {
  const offense = 0.55 * batting.onBase + 0.45 * batting.slugging;
  if (position === 'DH') return offense;
  const { handling = 0, arm = 0, exchange = 0 } = player.fieldingProfile ?? {};
  return (
    offense +
    0.016 * handling +
    0.008 * arm +
    (position === 'C' ? 0.012 * exchange : 0.008 * (player.traits?.reads ?? 0))
  );
}

function chooseRest(
  lineup: Lineup,
  bench: Lineup,
  { policy, workload }: PregameContext,
  score: (player: LineupPlayer) => RatedBatter,
  minimumLoad: number,
  used: ReadonlySet<string> = new Set(),
): Adjustment | undefined {
  if (!workload) return undefined;
  const relief = workload.scheduledBreak ? policy.rest.scheduledBreakRelief : 0;
  const candidates = lineup
    .flatMap((player, slot) => {
      const recent = workload.recent.get(player.id);
      if (!recent || player.position === 'P' || used.has(player.id)) return [];
      const load = restLoad(player.position, recent, policy.rest) - relief;
      return load >= minimumLoad ? [{ player, slot, load }] : [];
    })
    .sort((a, b) => b.load - a.load);
  const dhSlot = lineup.findIndex(({ position }) => position === 'DH');
  const catchers = [...lineup, ...bench].filter((player) => canCover(player, 'C')).length;

  for (const { player, slot, load } of candidates) {
    const position = player.position as Position;
    const dh = lineup[dhSlot];
    const acceptableDrop = policy.rest.maximumValueDrop * Math.min(1.5, load);
    const baseline = playerValue(player, position, score(player));
    if (
      dh &&
      !used.has(dh.id) &&
      position !== 'DH' &&
      (position !== 'C' || catchers > 2) &&
      canCover(dh, position) &&
      playerValue(dh, position, score(dh)) >= baseline - acceptableDrop
    ) {
      return rotateDh(lineup, bench, slot, dhSlot, position);
    }
    const replacement = eligibleReserves(bench, player, position)
      .filter((reserve) => !used.has(reserve.id))
      .filter(
        (reserve) => !policy.regulars || preservesCatcher(lineup, bench, slot, reserve, position),
      )
      .map((reserve) => ({ reserve, value: playerValue(reserve, position, score(reserve)) }))
      .sort((a, b) => b.value - a.value)[0];
    if (replacement && replacement.value >= baseline - acceptableDrop) {
      return replaceAtSlot(lineup, bench, slot, player, replacement.reserve, position, 'rest');
    }
  }
  return undefined;
}

function chooseDhRotation(
  lineup: Lineup,
  bench: Lineup,
  { policy, workload }: PregameContext,
  score: (player: LineupPlayer) => RatedBatter,
  postseason: number,
) {
  if (!policy.regulars || !workload || workload.scheduledBreak) return undefined;
  const dhSlot = lineup.findIndex(({ position }) => position === 'DH');
  const dh = lineup[dhSlot];
  if (!dh) return undefined;
  let longest = policy.regulars.dhFieldStarts * postseason;
  let choice: Adjustment | undefined;
  for (const [slot, player] of lineup.entries()) {
    const position = player.position;
    if (position === 'C' || position === 'P' || position === 'DH' || !canCover(dh, position))
      continue;
    const starts = workload.recent.get(player.id)?.consecutiveFieldStarts ?? 0;
    if (
      starts < longest ||
      playerValue(dh, position, score(dh)) <
        playerValue(player, position, score(player)) - policy.rest.maximumValueDrop
    )
      continue;
    longest = starts;
    choice = rotateDh(lineup, bench, slot, dhSlot, position);
  }
  return choice;
}

function rotateDh(
  lineup: Lineup,
  bench: Lineup,
  slot: number,
  dhSlot: number,
  position: Position,
): Adjustment {
  const card = [...lineup];
  card[slot] = { ...lineup[slot], position: 'DH', unfamiliarPosition: undefined };
  card[dhSlot] = { ...lineup[dhSlot], position, unfamiliarPosition: undefined };
  return {
    lineup: card,
    bench,
    change: { reason: 'dhRest', player: identity(lineup[slot]), position: 'DH' },
  };
}

function secondRest(
  first: Adjustment,
  context: PregameContext,
  score: (player: LineupPlayer) => RatedBatter,
  postseason: number,
): Adjustment {
  const settings = context.policy.regulars;
  if (!settings || first.change.reason !== 'rest') return first;
  const used = new Set([first.change.player.id, first.change.replaces?.id ?? '']);
  const next = chooseRest(
    first.lineup,
    first.bench,
    context,
    score,
    postseason * settings.secondRestMinimumLoad,
    used,
  );
  return next ? { ...next, change: first.change, extraChanges: [next.change] } : first;
}

function preservesCatcher(
  lineup: Lineup,
  bench: Lineup,
  slot: number,
  incoming: LineupPlayer,
  position: Position,
) {
  if (position === 'C' || !hasSpareCoverage({ lineup, bench }, 'C')) return true;
  return hasSpareCoverage(
    {
      lineup: lineup.filter((_, index) => index !== slot),
      bench: [...bench.filter(({ id }) => id !== incoming.id), lineup[slot]],
    },
    'C',
  );
}

function choosePerformance(
  lineup: Lineup,
  bench: Lineup,
  { policy, workload }: PregameContext,
  score: (player: LineupPlayer) => RatedBatter,
  postseason: number,
  mayChange: (starter: LineupPlayer, reserve: LineupPlayer) => boolean = () => true,
): Adjustment | undefined {
  if (!policy.regulars || !workload) return undefined;
  let threshold = policy.regulars.performanceThreshold * postseason;
  let best: Adjustment | undefined;
  for (const [slot, starter] of lineup.entries()) {
    if (starter.position === 'P') continue;
    const position = starter.position;
    const starterValue = playerValue(starter, position, score(starter));
    for (const reserve of eligibleReserves(bench, starter, position).filter((player) =>
      mayChange(starter, player),
    )) {
      const sample = workload.seasonBatting.get(reserve.id)?.plateAppearances ?? 0;
      if (
        sample < policy.minimumSeasonPA ||
        !preservesCatcher(lineup, bench, slot, reserve, position)
      )
        continue;
      const recentStarts = workload.recent.get(reserve.id)?.consecutiveStarts ?? 0;
      const gain =
        playerValue(reserve, position, score(reserve)) -
        starterValue -
        (recentStarts === 0 ? policy.regulars.preferredStarterEdge : 0);
      if (gain <= threshold) continue;
      threshold = gain;
      best = replaceAtSlot(lineup, bench, slot, starter, reserve, position, 'performance');
    }
  }
  return best;
}

function restLoad(position: Position, recent: RecentLineupWorkload, rest: LineupPolicy['rest']) {
  const batting = recent.consecutiveStarts / rest.consecutiveStarts;
  if (position === 'DH') return batting;
  const fielding = recent.consecutiveFieldStarts / rest.consecutiveFieldStarts;
  const catching =
    position === 'C' && recent.consecutiveCatcherStarts > 0
      ? Math.max(
          recent.consecutiveCatcherStarts / rest.consecutiveCatcherStarts,
          (recent.catcherOuts ?? 0) / rest.catcherOuts,
        )
      : 0;
  return Math.max(batting, fielding, catching);
}

function chooseMatchup(
  lineup: Lineup,
  bench: Lineup,
  { opposingHand, policy }: PregameContext,
  score: (player: LineupPlayer) => RatedBatter,
  postseason: number,
): Adjustment | undefined {
  let best: Adjustment | undefined;
  let threshold = policy.changeThreshold * postseason;
  for (const [slot, player] of lineup.entries()) {
    const { position } = player;
    if (position === 'P' || !player.bats || battingHand(player, opposingHand) !== opposingHand)
      continue;
    const baseline = playerValue(player, position, score(player));
    for (const reserve of eligibleReserves(bench, player, position)) {
      if (!reserve.bats || battingHand(reserve, opposingHand) === opposingHand) continue;
      if (policy.regulars && !preservesCatcher(lineup, bench, slot, reserve, position)) continue;
      const gain =
        playerValue(reserve, position, score(reserve)) -
        baseline +
        policy.oppositeHandBonus -
        (policy.regulars?.preferredStarterEdge ?? 0);
      if (gain <= threshold) continue;
      threshold = gain;
      best = replaceAtSlot(lineup, bench, slot, player, reserve, position, 'matchup');
    }
  }
  return best;
}

function chooseOrder(
  lineup: Lineup,
  bench: Lineup,
  score: (player: LineupPlayer) => RatedBatter,
  minimum: number,
): Adjustment | undefined {
  let best = -1;
  for (const [slot, player] of lineup.entries()) {
    const next = lineup[slot + 1];
    if (!next || player.position === 'P' || next.position === 'P') continue;
    const fit = (batter: LineupPlayer, at: number) => {
      const { onBase, slugging } = score(batter);
      return onBaseWeights[at] * onBase + (1 - onBaseWeights[at]) * slugging;
    };
    const gain = fit(next, slot) + fit(player, slot + 1) - fit(player, slot) - fit(next, slot + 1);
    if (gain <= minimum) continue;
    minimum = gain;
    best = slot;
  }
  if (best < 0) return undefined;
  const card = [...lineup];
  [card[best], card[best + 1]] = [card[best + 1], card[best]];
  return {
    lineup: card,
    bench,
    change: {
      reason: 'battingOrder',
      player: identity(card[best]),
      position: card[best].position,
      battingSlot: best + 1,
    },
  };
}

function eligibleReserves(bench: Lineup, outgoing: LineupPlayer, position: Position) {
  const catchers = bench.filter((player) => canCover(player, 'C')).length;
  return bench.filter(
    (player) =>
      (!player.trainedPitcher || player.twoWay?.role === 'batter') &&
      canCover(player, position) &&
      (position === 'C' || catchers !== 1 || canCover(outgoing, 'C') || !canCover(player, 'C')),
  );
}

function replaceAtSlot(
  lineup: Lineup,
  bench: Lineup,
  slot: number,
  outgoing: LineupPlayer,
  incoming: LineupPlayer,
  position: Position,
  reason: 'rest' | 'matchup' | 'performance',
): Adjustment {
  const card = [...lineup];
  card[slot] = {
    ...incoming,
    position,
    unfamiliarPosition: incoming.twoWay?.role === 'batter' && position !== 'DH' ? true : undefined,
  };
  return {
    lineup: card,
    bench: [...bench.filter(({ id }) => id !== incoming.id), outgoing],
    change: { reason, player: identity(incoming), replaces: identity(outgoing), position },
  };
}

function identity({ id, name }: LineupPlayer) {
  return { id, name };
}

/** Shared legal-card stages; legacy orchestration above remains unchanged. */
export const pregameStages = {
  chooseRest,
  secondRest,
  chooseDhRotation,
  choosePerformance,
  chooseMatchup,
  playerValue,
  eligibleReserves,
  preservesCatcher,
  replaceAtSlot,
};

export function battingProjection(player: LineupPlayer): RatedBatter {
  const contact = player.battingProfile?.contact ?? 0;
  const power = player.battingProfile?.power ?? 0;
  const onBase = 0.315 + contact * 0.042 + (player.traits?.reads ?? 0) * 0.016;
  const slugging = 0.405 + power * 0.075 + contact * 0.034;
  return { onBase, slugging };
}
