import type { ExhibitionTeam, LineupPlayer, OpeningLineupChange } from '#models/exhibition';
import type { FrozenManagerStrategy, PreferredPlayer } from '#models/league/manager-strategy';
import { evaluateBatter, type BattingEstimate } from '../evaluation.ts';
import type { LineupWorkload } from '#simulation/models/lineup-policy';
import { orderBatters } from './order.ts';

export function preferredCard(
  team: ExhibitionTeam,
  changes: readonly OpeningLineupChange[],
  score: (p: LineupPlayer) => BattingEstimate,
  eligible: (p: LineupPlayer) => boolean,
  workload?: LineupWorkload,
  opening = false,
) {
  const strategy = team.managerStrategy!,
    before = strategy.plan.lineup;
  let preference = [...before];
  for (const change of changes) {
    const slot = preference.findIndex(
      (p) => p.id === change.replaces?.id && p.position === change.position,
    );
    if (slot >= 0 && !preference.some((p) => p.id === change.player.id))
      preference[slot] = {
        id: change.player.id,
        position: change.position as PreferredPlayer['position'],
      };
  }
  const pool = new Map([...team.lineup, ...(team.available?.bench ?? [])].map((p) => [p.id, p]));
  const dormant = !team.lineup.some((p) => p.position === 'DH')
    ? preference.findIndex((p) => p.position === 'DH')
    : -1;
  const card = preference.flatMap((p, index) => {
    const player = pool.get(p.id);
    return player ? [{ ...player, position: index === dormant ? ('P' as const) : p.position }] : [];
  });
  if (card.length !== preference.length) return preference;
  const ordered = orderBatters(
    card,
    score,
    {
      ...strategy.policy,
      orderThreshold:
        strategy.policy.orderThreshold + (opening ? 0 : supportedMargin(card, strategy, workload)),
    },
    strategy.traits.tactics,
  );
  if (!ordered.every((p, i) => p.id === card[i].id || eligible(p))) return preference;
  preference = ordered.map((p, i) => ({
    id: p.id,
    position: i === dormant ? 'DH' : (p.position as PreferredPlayer['position']),
  }));
  return preference;
}
function supportedMargin(
  card: readonly LineupPlayer[],
  strategy: FrozenManagerStrategy,
  workload?: LineupWorkload,
) {
  const supported = card
    .filter((p) => p.position !== 'P')
    .every((player) => corroborated(player, strategy, workload));
  const direction = supported ? -1 : 1;
  return (
    strategy.policy.reversalMargin *
    (1 + direction * strategy.traits.adaptability * strategy.policy.tuning.adaptabilityEffect)
  );
}
function corroborated(
  player: LineupPlayer,
  strategy: FrozenManagerStrategy,
  workload?: LineupWorkload,
) {
  const recent = workload?.recentBatting?.get(player.id),
    season = workload?.seasonBatting.get(player.id);
  if (
    !recent ||
    !season ||
    recent.plateAppearances < strategy.policy.recentPA ||
    season.plateAppearances < strategy.policy.minimumPA
  )
    return false;
  const projected = evaluateBatter(player, { ...strategy.policy, evaluationUncertainty: 0 });
  const prior = projected.onBase + projected.slugging;
  return (recent.onBase + recent.slugging - prior) * (season.onBase + season.slugging - prior) >= 0;
}
export function preferenceChanges(
  strategy: FrozenManagerStrategy,
  preferred: readonly PreferredPlayer[],
) {
  const changed = preferred.flatMap((player, index) => {
    const previous = strategy.plan.lineup[index];
    if (player.id === previous?.id && player.position === previous.position) return [];
    return previous ? [previous.id, player.id] : [player.id];
  });
  return [...new Set(changed)];
}
