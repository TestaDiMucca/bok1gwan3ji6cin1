import type { ExhibitionTeam, LineupPlayer, OpeningLineupChange } from '#models/exhibition';
import type { FrozenManagerStrategy } from '#models/league/manager-strategy';
import {
  pregameStages as stages,
  type PregameContext,
} from '#simulation/decisions/managers/pregame-lineup';
import { evaluateBatter, evidenceReady, type BattingEstimate } from '../evaluation.ts';
import { orderBatters } from './order.ts';
import { preferredCard, preferenceChanges } from './preferences.ts';

type Adjustment = NonNullable<ReturnType<typeof stages.chooseRest>>;
type Score = (player: LineupPlayer) => BattingEstimate;
interface Card {
  lineup: readonly LineupPlayer[];
  bench: readonly LineupPlayer[];
  changes: OpeningLineupChange[];
}
export function chooseStrategicLineup(team: ExhibitionTeam, input: PregameContext) {
  const strategy = team.managerStrategy!,
    { policy, plan } = strategy;
  const context = configuredContext(input, strategy);
  const opening = plan.completedGames === 0;
  const score: Score = (player) => {
    const current = context.workload?.seasonBatting.get(player.id);
    const historical =
      opening && (!current || current.plateAppearances < policy.minimumPA)
        ? context.workload?.historicalBatting?.get(player.id)
        : undefined;
    const sample = current && current.plateAppearances >= policy.minimumPA ? current : historical;
    if (opening && (!sample || sample.plateAppearances < policy.minimumPA))
      return traitEstimate(player);
    return evaluateBatter(
      player,
      policy,
      sample ?? current,
      `${strategy.managerId}/${plan.completedGames}`,
    );
  };
  const eligible = (player: LineupPlayer) =>
    evidenceReady(
      player.id,
      context.workload?.seasonBatting.get(player.id)?.plateAppearances ?? 0,
      policy,
      plan.completedGames,
      plan.changedAt,
    );
  let card: Card = { lineup: team.lineup, bench: team.available?.bench ?? [], changes: [] };
  card = promotions(card, context, score, eligible);
  const preferred = preferredCard(
    team,
    card.changes,
    score,
    opening ? () => true : eligible,
    context.workload,
    opening,
  );
  const lastingCount = card.changes.length;
  card = temporaryCard(card, context, score, strategy);
  const lineup = orderBatters(card.lineup, score, policy, strategy.traits.tactics);
  const used = new Set(lineup.map((p) => p.id));
  const pool = [...(team.available?.bench ?? []), ...team.lineup, ...card.bench];
  return {
    lineup,
    bench: [...new Map(pool.filter((p) => !used.has(p.id)).map((p) => [p.id, p])).values()],
    changes: finalChanges(team.lineup, lineup, card.changes),
    strategy: {
      ...strategy,
      preferredLineup: preferred,
      persistentChanges: opening ? [] : preferenceChanges(strategy, preferred),
      temporaryChanges: card.changes
        .slice(lastingCount)
        .filter((c) => c.reason === 'performance')
        .flatMap((c) => (c.replaces ? [c.replaces.id] : [])),
    },
  };
}

function traitEstimate(player: LineupPlayer): BattingEstimate {
  const reads = player.traits?.reads ?? 0;
  return {
    onBase: 0.315 + reads * 0.024 + (player.traits?.speed ?? 0) * 0.012,
    slugging: 0.405 + (player.traits?.strength ?? 0) * 0.04 + reads * 0.008,
  };
}
function configuredContext(input: PregameContext, strategy: FrozenManagerStrategy): PregameContext {
  const { policy } = strategy;
  return {
    ...input,
    policy: {
      ...input.policy,
      minimumSeasonPA: policy.minimumPA,
      changeThreshold: policy.changeThreshold,
      oppositeHandBonus:
        input.policy.oppositeHandBonus *
        (policy.tuning.tacticsFloor + strategy.traits.tactics * policy.tuning.tacticsScale),
      regulars: input.policy.regulars
        ? { ...input.policy.regulars, performanceThreshold: policy.performanceThreshold }
        : undefined,
    },
  };
}
function apply(card: Card, next: Adjustment | undefined): Card {
  if (!next) return card;
  const selected = new Set(next.lineup.map((p) => p.id));
  const bench = [
    ...new Map(
      [...card.bench, ...next.bench].filter((p) => !selected.has(p.id)).map((p) => [p.id, p]),
    ).values(),
  ];
  return {
    lineup: next.lineup,
    bench,
    changes: [...card.changes, next.change, ...(next.extraChanges ?? [])],
  };
}
function promotions(
  initial: Card,
  context: PregameContext,
  score: Score,
  eligible: (p: LineupPlayer) => boolean,
) {
  let card = initial;
  const blocked = new Set<string>();
  for (let pass = 0; pass < 9; pass++) {
    const next = stages.choosePerformance(
      card.lineup,
      card.bench,
      context,
      score,
      postseason(context),
      (starter, reserve) =>
        eligible(starter) &&
        eligible(reserve) &&
        !blocked.has(starter.id) &&
        !blocked.has(reserve.id),
    );
    if (!next) break;
    card = apply(card, next);
    blocked.add(next.change.player.id);
    if (next.change.replaces) blocked.add(next.change.replaces.id);
  }
  return card;
}
function temporaryCard(
  initial: Card,
  context: PregameContext,
  score: Score,
  strategy: FrozenManagerStrategy,
) {
  let card = initial;
  const rest = stages.chooseRest(card.lineup, card.bench, context, score, postseason(context));
  if (rest) card = apply(card, stages.secondRest(rest, context, score, postseason(context)));
  const dhRest = card.changes.some((c) => c.reason === 'dhRest');
  if (!dhRest)
    card = apply(
      card,
      stages.chooseDhRotation(card.lineup, card.bench, context, score, postseason(context)),
    );
  const resting = new Set(
    card.changes.filter((c) => c.reason === 'rest').map((c) => c.replaces?.id),
  );
  card = { ...card, bench: card.bench.filter((p) => !resting.has(p.id)) };
  const slump = temporarySlump(card, context, score, strategy);
  card = apply(card, slump);
  if (slump?.change.replaces) resting.add(slump.change.replaces.id);
  for (let pass = 0; pass < 9; pass++) {
    const candidates = card.bench.filter((p) => !resting.has(p.id));
    const next = stages.chooseMatchup(card.lineup, candidates, context, score, postseason(context));
    if (!next) break;
    card = apply(card, next);
    if (next.change.replaces) resting.add(next.change.replaces.id);
  }
  return card;
}
function postseason(context: PregameContext) {
  return context.phase === 'postseason' ? context.policy.postseasonMultiplier : 1;
}
function temporarySlump(
  card: Card,
  context: PregameContext,
  score: Score,
  strategy: FrozenManagerStrategy,
): Adjustment | undefined {
  for (const [slot, player] of card.lineup.entries()) {
    const sample = context.workload?.recentBatting?.get(player.id),
      value = score(player);
    if (
      player.position === 'P' ||
      !sample ||
      strategy.plan.completedGames - (strategy.plan.temporaryAt?.[player.id] ?? -Infinity) <
        strategy.policy.tuning.slumpCooldown ||
      sample.plateAppearances < strategy.policy.recentPA ||
      sample.onBase + sample.slugging >=
        value.onBase + value.slugging - strategy.policy.tuning.slumpDeficit
    )
      continue;
    const reserves = stages
      .eligibleReserves(card.bench, player, player.position)
      .filter((reserve) =>
        stages.preservesCatcher(
          card.lineup,
          card.bench,
          slot,
          reserve,
          player.position as Exclude<LineupPlayer['position'], 'P'>,
        ),
      )
      .sort(
        (a, b) =>
          stages.playerValue(
            b,
            player.position as Exclude<LineupPlayer['position'], 'P'>,
            score(b),
          ) -
            stages.playerValue(
              a,
              player.position as Exclude<LineupPlayer['position'], 'P'>,
              score(a),
            ) || a.id.localeCompare(b.id),
      );
    const reserve = reserves[0];
    if (
      reserve &&
      score(reserve).onBase + score(reserve).slugging >=
        value.onBase + value.slugging - strategy.policy.tuning.slumpValueDrop
    )
      return stages.replaceAtSlot(
        card.lineup,
        card.bench,
        slot,
        player,
        reserve,
        player.position,
        'performance',
      );
  }
  return undefined;
}
function finalChanges(
  before: readonly LineupPlayer[],
  after: readonly LineupPlayer[],
  changes: readonly OpeningLineupChange[],
): OpeningLineupChange[] {
  return after.flatMap((player, index) => netChange(before, player, index, changes));
}
function netChange(
  before: readonly LineupPlayer[],
  player: LineupPlayer,
  index: number,
  changes: readonly OpeningLineupChange[],
): OpeningLineupChange[] {
  const original = before.find((p) => p.id === player.id);
  const change = [...changes]
    .reverse()
    .find((c) => c.player.id === player.id && c.position === player.position);
  if (!original) return change ? [{ ...change, battingSlot: index + 1 }] : [];
  if (original.position !== player.position)
    return [
      {
        ...(change ?? {
          reason: 'dhRest' as const,
          player: { id: player.id, name: player.name },
          position: player.position,
        }),
        battingSlot: index + 1,
      },
    ];
  return before[index]?.id === player.id
    ? []
    : [
        {
          reason: 'battingOrder',
          player: { id: player.id, name: player.name },
          position: player.position,
          battingSlot: index + 1,
        },
      ];
}
