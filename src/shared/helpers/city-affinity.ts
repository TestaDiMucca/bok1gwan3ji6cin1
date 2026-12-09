import type { WeightedInterest } from '#models/world-enrichment';
export function cityAffinity(
  player: {
    readonly hometown?: string;
    readonly birthplace?: import('#models/birthplace').Birthplace;
    readonly interests?: readonly string[];
  },
  city: { readonly id: string; readonly scene: readonly WeightedInterest[] },
) {
  const selected = new Set(player.interests ?? []);
  const total = city.scene.reduce((sum, { weight }) => sum + weight, 0);
  const matching = city.scene.reduce(
    (sum, { id, weight }) => sum + (selected.has(id) ? weight : 0),
    0,
  );
  return {
    hometown:
      (player.hometown ??
        (player.birthplace?.kind === 'city' ? player.birthplace.cityId : undefined)) === city.id,
    scene: total > 0 ? matching / total : 0,
  };
}
