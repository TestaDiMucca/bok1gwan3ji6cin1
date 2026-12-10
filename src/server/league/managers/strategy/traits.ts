import { randomFor } from '#helpers/generation/selection';
import { managerTraitKeys, type ManagerTraits } from '#models/league/manager';
import { invalid } from '#server/management/errors';

export function generatedManagerTraits(id: string): ManagerTraits {
  return Object.fromEntries(
    managerTraitKeys.map((key) => [
      key,
      Math.round((randomFor(951, `${id}/manager-trait-v1/${key}`)() * 2 - 1) * 100) / 100,
    ]),
  ) as unknown as ManagerTraits;
}
export function validateManagerTraits(value: unknown): ManagerTraits {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid('Choose valid manager traits.');
  const input = value as Record<string, unknown>;
  const entries = managerTraitKeys.map((key) => {
    const rating = input[key];
    if (typeof rating !== 'number' || !Number.isFinite(rating) || rating < -1 || rating > 1)
      invalid('Manager traits must be finite ratings between -1 and 1.');
    return [key, rating];
  });
  return Object.fromEntries(entries) as unknown as ManagerTraits;
}
