import { randomFor } from '#helpers/generation/selection';
import type { ManagerQuirk, ManagerQuirkKey } from '#models/league/manager';

export function generatedManagerQuirks(id: string): readonly ManagerQuirk[] {
  const random = randomFor(775, `${id}/personality-v1`);
  const options: readonly ManagerQuirkKey[] = [
    'careful',
    'risky',
    'shortLeash',
    'passive',
    'wellResearched',
    'noFilter',
  ];
  const first = options[Math.floor(random() * options.length)];
  const remaining = options.filter(
    (key) =>
      key !== first &&
      !(['careful', 'risky'].includes(first) && ['careful', 'risky'].includes(key)),
  );
  return [first, remaining[Math.floor(random() * remaining.length)]].map((key) => ({
    key,
    strength: Math.round((0.5 + random() * 0.5) * 100) / 100,
  }));
}
