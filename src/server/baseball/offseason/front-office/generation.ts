import { frontOfficePolicy } from '#data/offseason/front-office-policy';
import { randomFor } from '#helpers/generation/selection';
import { sampleWeighted } from '#helpers/generation/weighted-pool';
import { frontOfficeQuirkCatalog, frontOfficeQuirksConflict } from '#models/front-office-quirks';
import type { FrontOfficeQuirk, FrontOfficeQuirkKey } from '#models/front-office';

export function generateFrontOfficeQuirks(seed: number, teamId: string): FrontOfficeQuirk[] {
  const count =
    sampleWeighted(
      frontOfficePolicy.countWeights,
      1,
      randomFor(seed, `${teamId}/front-office-count/${frontOfficePolicy.version}`),
    )[0]?.count ?? 0;
  const random = randomFor(seed, `${teamId}/front-office-selection/${frontOfficePolicy.version}`);
  const selected: FrontOfficeQuirk[] = [];
  while (selected.length < count) {
    const available = frontOfficeQuirkCatalog
      .filter(({ key }) => key !== 'cohesion')
      .filter(({ key }) =>
        selected.every((quirk) => quirk.key !== key && !frontOfficeQuirksConflict(quirk.key, key)),
      )
      .map((quirk) => ({ quirk, weight: frontOfficePolicy.quirkWeights[quirk.key] }));
    const choice = sampleWeighted(available, 1, random)[0]?.quirk;
    if (!choice) break;
    const [minimum, maximum] = choice.strength;
    selected.push({
      key: choice.key,
      strength: Math.round((minimum + random() * (maximum - minimum)) * 100) / 100,
    });
  }
  // Use a separate draw so adding cohesion leaves the other quirk draws stable.
  const cohesionRandom = randomFor(
    seed,
    `${teamId}/front-office-cohesion-selection/${frontOfficePolicy.version}`,
  );
  const totalWeight = Object.values(frontOfficePolicy.quirkWeights).reduce(
    (sum, weight) => sum + weight,
    0,
  );
  if (selected.length && cohesionRandom() < frontOfficePolicy.quirkWeights.cohesion / totalWeight) {
    const index = Math.floor(cohesionRandom() * selected.length);
    const [minimum, maximum] = frontOfficeQuirkCatalog.find(
      ({ key }) => key === 'cohesion',
    )!.strength;
    selected[index] = {
      key: 'cohesion',
      strength: Math.round((minimum + cohesionRandom() * (maximum - minimum)) * 100) / 100,
    };
  }
  return selected;
}

export function validateFrontOfficeQuirks(input: unknown): FrontOfficeQuirk[] {
  if (!Array.isArray(input) || input.length > frontOfficeQuirkCatalog.length)
    throw new Error('Choose valid front-office quirks.');
  const result = input.map((value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Choose valid front-office quirks.');
    const row = value as Record<string, unknown>;
    if (typeof row.key !== 'string' || typeof row.strength !== 'number')
      throw new Error('Choose valid front-office quirks.');
    const definition = frontOfficeQuirkCatalog.find(({ key }) => key === row.key);
    if (
      !definition ||
      !Number.isFinite(row.strength) ||
      (row.strength !== 0 && row.strength < definition.strength[0]) ||
      row.strength > definition.strength[1]
    )
      throw new Error('Choose a valid front-office quirk strength.');
    return { key: definition.key as FrontOfficeQuirkKey, strength: row.strength };
  });
  if (
    new Set(result.map(({ key }) => key)).size !== result.length ||
    result.some(
      ({ key }, index) =>
        result[index].strength > 0 &&
        result
          .slice(index + 1)
          .some((other) => other.strength > 0 && frontOfficeQuirksConflict(key, other.key)),
    )
  )
    throw new Error('Choose compatible front-office quirks.');
  return result;
}
