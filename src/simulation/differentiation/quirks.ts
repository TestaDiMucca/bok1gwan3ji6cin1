import { playerQuirkTuning, type PlayerQuirkTuning } from '#data/differentiation/quirk-tuning';
import { playerQuirkCatalog } from '#data/differentiation/quirks';
import type { PlayerQuirk, PlayerQuirkKey } from '#models/differentiation';
import type { Player } from '#models/exhibition';
import { randomFor } from '#helpers/generation/selection';

export function quirkStrength(player: Pick<Player, 'quirks'>, key: PlayerQuirkKey): number {
  const value = player.quirks?.find((quirk) => quirk.key === key)?.strength ?? 0;
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function generateQuirks(
  seed: number,
  id: string,
  role: 'batter' | 'pitcher',
  chance: number,
  excluded: readonly PlayerQuirkKey[] = [],
  weights: PlayerQuirkTuning['weights'] = playerQuirkTuning.weights,
  superUtilityChance: number = playerQuirkTuning.superUtilityChance,
  utilityMultiplier = 1,
): readonly PlayerQuirk[] {
  if (!Number.isFinite(chance) || chance < 0 || chance > 1)
    throw new Error('Quirk chance must be between zero and one.');
  const superRandom = randomFor(seed, `${id}/super-utility-v1`);
  const superUtility =
    role === 'batter' &&
    chance > 0 &&
    !excluded.includes('superUtility') &&
    weights.superUtility > 0 &&
    superRandom() < Math.min(1, superUtilityChance * utilityMultiplier)
      ? [
          {
            key: 'superUtility' as const,
            strength: Math.round((0.35 + superRandom() * 0.65) * 100) / 100,
          },
        ]
      : [];
  const random = randomFor(seed, `${id}/quirks-v1`);
  if (random() >= chance) return superUtility;
  const eligible = playerQuirkCatalog.filter(
    (quirk) =>
      quirk.key !== 'superUtility' &&
      (!quirk.role || quirk.role === role) &&
      !excluded.includes(quirk.key),
  );
  const total = eligible.reduce((sum, quirk) => {
    const weight = weights[quirk.key];
    if (!Number.isFinite(weight) || weight < 0)
      throw new Error(`Invalid quirk weight: ${quirk.key}.`);
    return sum + weight;
  }, 0);
  if (!(total > 0)) return superUtility;
  let draw = random() * total;
  const selected = eligible.find((quirk) => (draw -= weights[quirk.key]) < 0)!;
  return [
    ...superUtility,
    {
      key: selected.key,
      strength:
        Math.round(
          (selected.strength[0] + random() * (selected.strength[1] - selected.strength[0])) * 100,
        ) / 100,
    },
  ];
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
