import { randomFor } from '#helpers/generation/selection';
import { quirkCountWeights } from '#data/differentiation/quirk-tuning';
import { sampleWeighted } from '#helpers/generation/weighted-pool';
import {
  managerQuirkCatalog,
  managerQuirksConflict,
  type ManagerQuirk,
} from '#models/manager-quirks';

export function generatedManagerQuirks(
  id: string,
  countWeights: readonly { readonly count: number; readonly weight: number }[] = quirkCountWeights,
): readonly ManagerQuirk[] {
  const count =
    sampleWeighted(countWeights, 1, randomFor(775, `${id}/manager-quirk-count-v2`))[0]?.count ?? 0;
  const random = randomFor(775, `${id}/manager-quirk-selection-v2`);
  const selected: ManagerQuirk[] = [];
  while (selected.length < count) {
    const available = managerQuirkCatalog
      .filter(({ key }) =>
        selected.every(
          (existing) => existing.key !== key && !managerQuirksConflict(existing.key, key),
        ),
      )
      .map((quirk) => ({ quirk, weight: 1 }));
    const choice = sampleWeighted(available, 1, random)[0]?.quirk;
    if (!choice) break;
    const [minimum, maximum] = choice.strength;
    selected.push({
      key: choice.key,
      strength: Math.round((minimum + random() * (maximum - minimum)) * 100) / 100,
    });
  }
  return selected;
}
