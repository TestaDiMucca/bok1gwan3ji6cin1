import type { Player } from '#models/exhibition';
import type { SubjectForm } from '#models/differentiation';
import type { NewQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import { randomFor } from '#helpers/generation/selection';
import { quirkStrength } from './quirks.ts';

/** Each distinct teammate can end a personal hot streak after the game. */
export function applyDowners(
  forms: Record<string, SubjectForm>,
  players: readonly Player[],
  seed: number,
  tuning: NewQuirkTuning,
) {
  const unique = [...new Map(players.map((p) => [p.id, p])).values()];
  for (const target of unique) {
    const form = forms[target.id];
    if (!form?.modifiers.some((m) => m.kind === 'hot' && (!m.source || m.source === 'quirk')))
      continue;
    const composure = Math.max(0, Math.min(1, ((target.traits?.composure ?? 0) + 1) / 2));
    const clears = unique.some((other) => {
      if (other.id === target.id) return false;
      const chance = tuning.downerChance * quirkStrength(other, 'downer') * (1 - composure);
      return chance > 0 && randomFor(seed, `${other.id}/${target.id}/downer`)() < chance;
    });
    if (clears)
      forms[target.id] = {
        ...form,
        modifiers: form.modifiers.filter(
          (m) => m.kind !== 'hot' || (m.source && m.source !== 'quirk'),
        ),
      };
  }
}
