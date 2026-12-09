import { playerQuirkTuning, type PlayerQuirkTuning } from '#data/differentiation/quirk-tuning';
import type { PlayerQuirk, QuirkGeneration } from '#models/differentiation';
import { hasValidTwoWay } from '#server/management/players/rosters';
import { generateQuirks } from '#simulation/differentiation/quirks';

const same = (left: unknown, right: unknown) =>
  JSON.stringify(left ?? []) === JSON.stringify(right ?? []);

export function fillGeneratedQuirks(
  profile: Record<string, unknown>,
  id: string,
  role: 'batter' | 'pitcher',
  tuning: PlayerQuirkTuning = playerQuirkTuning,
): boolean {
  const existing = Array.isArray(profile.quirks) ? (profile.quirks as PlayerQuirk[]) : [];
  const origin = profile.quirkGeneration as QuirkGeneration | undefined;
  if (!canRefresh(existing, origin)) return false;
  const previous = origin?.source === 'generated' ? origin : undefined;
  const seed = previous?.seed ?? 0;
  const generated = generateQuirks(
    seed,
    id,
    role,
    tuning.chance,
    hasValidTwoWay(profile.twoWay, role) ? [] : ['fullTwp'],
    tuning.weights,
    tuning.superUtilityChance ?? playerQuirkTuning.superUtilityChance,
    previous?.utilityMultiplier,
  );
  const next: QuirkGeneration = {
    source: 'generated',
    seed,
    quirks: generated,
    ...utilityProvenance(previous),
  };
  if (same(existing, generated) && JSON.stringify(origin) === JSON.stringify(next)) return false;
  profile.quirks = generated;
  profile.quirkGeneration = next;
  return true;
}

function canRefresh(existing: readonly PlayerQuirk[], origin?: QuirkGeneration): boolean {
  if (origin?.source === 'manual') return false;
  if (origin?.source === 'generated') return same(existing, origin.quirks);
  return existing.length === 0;
}

function utilityProvenance(origin?: Extract<QuirkGeneration, { source: 'generated' }>) {
  return origin?.utilityMultiplier === undefined
    ? {}
    : { utilityMultiplier: origin.utilityMultiplier };
}
