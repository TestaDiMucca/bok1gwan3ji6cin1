import type { QuirkGeneration } from '#models/differentiation';

export function saveQuirkGeneration(
  profile: Record<string, unknown>,
  previous: Record<string, unknown>,
): QuirkGeneration | undefined {
  if (profile.quirksEdited === true) return { source: 'manual' };
  const saved = (previous.quirkGeneration ?? profile.quirkGeneration) as
    QuirkGeneration | undefined;
  if (
    previous.quirks !== undefined &&
    profile.quirks !== undefined &&
    JSON.stringify(previous.quirks) !== JSON.stringify(profile.quirks)
  ) {
    return { source: 'manual' };
  }
  return saved;
}
