import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import type { DatabaseSync } from 'node:sqlite';
import type { CompatibleLeagueDraft } from '#models/management';
import { validateCalendarOptions } from '#server/baseball/league/season-publication';
import { managedLeague, readDraft } from './drafts.ts';

function supportedSizes(sizes: number[]): boolean {
  if (sizes.length === 1) return sizes[0] >= 4 && sizes[0] <= 12 && sizes[0] % 2 === 0;
  return sizes.length === 2 && sizes[0] === sizes[1] && [5, 6].includes(sizes[0]);
}

export function compatibleLeagueDraft(db: DatabaseSync, id: string): CompatibleLeagueDraft | null {
  const league = managedLeague(db, id);
  const { revision, draft } = readDraft(db, id);
  const sizes = draft.divisions.map(({ teams }) => teams.length);
  if (league.archived || draft.partner || draft.preset !== 'full' || !supportedSizes(sizes))
    return null;
  try {
    validateCalendarOptions({
      seed: draft.seed,
      preset: draft.preset,
      mode: draft.mode,
      openingDate: draft.openingDate || undefined,
      calendarTimeZone: hostTimeZone(),
    });
  } catch {
    return null;
  }
  return {
    template: sizes.length === 1 ? 'isles' : sizes[0] === 5 ? 'coastal' : 'continental',
    ...(sizes.length === 1 && { clubCount: sizes[0] }),
    revision,
    mode: draft.mode,
    openingDate: draft.mode === 'monthly' ? '' : draft.openingDate,
    preset: 'full',
  };
}
