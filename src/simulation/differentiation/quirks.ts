import { playerQuirkTuning, type PlayerQuirkTuning } from '#data/differentiation/quirk-tuning';
import { playerQuirkCatalog } from '#data/differentiation/quirks';
import type { PlayerQuirk, PlayerQuirkKey } from '#models/differentiation';
import type { Player } from '#models/exhibition';
import { randomFor } from '#helpers/generation/selection';
import { sampleWeighted } from '#helpers/generation/weighted-pool';

export function quirkStrength(player: Pick<Player, 'quirks'>, key: PlayerQuirkKey): number {
  const value = player.quirks?.find((quirk) => quirk.key === key)?.strength ?? 0;
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function generateQuirks(
  seed: number,
  id: string,
  role: 'batter' | 'pitcher',
  countWeights: PlayerQuirkTuning['countWeights'] = playerQuirkTuning.countWeights,
  excluded: readonly PlayerQuirkKey[] = [],
  weights: PlayerQuirkTuning['weights'] = playerQuirkTuning.weights,
  utilityMultiplier = 1,
): readonly PlayerQuirk[] {
  if (!Number.isFinite(utilityMultiplier) || utilityMultiplier < 0)
    throw new Error('Utility multiplier must be a non-negative number.');
  if (
    countWeights.some(
      ({ count, weight }) =>
        !Number.isInteger(count) || count < 0 || !Number.isFinite(weight) || weight < 0,
    ) ||
    !countWeights.some(({ weight }) => weight > 0)
  )
    throw new Error('Invalid quirk count weights.');

  const count = sampleWeighted(countWeights, 1, randomFor(seed, `${id}/quirk-count-v2`))[0].count;
  const random = randomFor(seed, `${id}/quirk-selection-v2`);
  const selected: PlayerQuirk[] = [];
  while (selected.length < count) {
    const groups = new Set(
      selected.map(
        ({ key }) => playerQuirkCatalog.find((quirk) => quirk.key === key)?.conflict ?? key,
      ),
    );
    const eligible = playerQuirkCatalog.flatMap((quirk) => {
      const group = quirk.conflict ?? quirk.key;
      if ((quirk.role && quirk.role !== role) || excluded.includes(quirk.key) || groups.has(group))
        return [];
      const weight = weights[quirk.key];
      if (!Number.isFinite(weight) || weight < 0)
        throw new Error(`Invalid quirk weight: ${quirk.key}.`);
      const adjustedWeight = weight * (quirk.key === 'superUtility' ? utilityMultiplier : 1);
      if (!Number.isFinite(adjustedWeight))
        throw new Error(`Invalid adjusted quirk weight: ${quirk.key}.`);
      return [{ quirk, weight: adjustedWeight }];
    });
    const choice = sampleWeighted(eligible, 1, random)[0];
    if (!choice) break;
    const { quirk } = choice;
    selected.push({
      key: quirk.key,
      strength:
        Math.round((quirk.strength[0] + random() * (quirk.strength[1] - quirk.strength[0])) * 100) /
        100,
    });
  }
  return selected;
}

export function validQuirks(
  value: unknown,
  role: 'batter' | 'pitcher',
): value is readonly PlayerQuirk[] {
  if (!Array.isArray(value)) return false;
  const groups = new Set<string>();
  return value.every((quirk: PlayerQuirk) => {
    if (!quirk || !Number.isFinite(quirk.strength) || quirk.strength < 0 || quirk.strength > 1)
      return false;
    const definition = playerQuirkCatalog.find(({ key }) => key === quirk.key);
    if (!definition || (definition.role && definition.role !== role)) return false;
    const group = definition.conflict ?? definition.key;
    if (groups.has(group)) return false;
    groups.add(group);
    return true;
  });
}
