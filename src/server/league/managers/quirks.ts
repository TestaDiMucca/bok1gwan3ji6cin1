import { randomFor } from '#helpers/generation/selection';
import {
  managerQuirkCatalog,
  managerQuirksConflict,
  type ManagerQuirk,
} from '#models/manager-quirks';

export function generatedManagerQuirks(id: string): readonly ManagerQuirk[] {
  const random = randomFor(775, `${id}/personality-v1`);
  const options = managerQuirkCatalog;
  const first = options[Math.floor(random() * options.length)];
  const remaining = options.filter(
    ({ key }) => key !== first.key && !managerQuirksConflict(first.key, key),
  );
  return [first, remaining[Math.floor(random() * remaining.length)]].map(
    ({ key, strength: [minimum, maximum] }) => ({
      key,
      strength: Math.round((minimum + random() * (maximum - minimum)) * 100) / 100,
    }),
  );
}
