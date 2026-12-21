import { randomFor } from '#helpers/generation/selection';
import { managerTraitKeys, type ManagerTraits } from '#models/league/manager';
import { invalid } from '#server/application/management/errors';
import type { ManagerQuirk } from '#models/manager-quirks';
import { newQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import { generatedManagerQuirks } from '../quirks.ts';

export function generatedManagerTraits(
  id: string,
  quirks: readonly ManagerQuirk[] = generatedManagerQuirks(id),
): ManagerTraits {
  const toxic = Math.max(0, Math.min(1, quirks.find((q) => q.key === 'toxic')?.strength ?? 0));
  return Object.fromEntries(
    managerTraitKeys.map((key) => [
      key,
      Math.round(
        Math.max(
          -1,
          Math.min(
            1,
            randomFor(951, `${id}/manager-trait-v1/${key}`)() * 2 -
              1 +
              toxic *
                (key === 'leadership'
                  ? -newQuirkTuning.managerToxicLeadership
                  : newQuirkTuning.managerToxicOther),
          ),
        ) * 100,
      ) / 100,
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
