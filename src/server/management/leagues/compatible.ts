import type { DatabaseSync } from 'node:sqlite';
import type { CompatibleLeagueDraft } from '#models/management';
import { validateCalendarOptions } from '#server/league/season-publication';
import { readWorld } from '#server/management/world/world';
import { managedLeague, readDraft } from './drafts.ts';

export function compatibleLeagueDraft(db: DatabaseSync, id: string): CompatibleLeagueDraft | null {
  const league = managedLeague(db, id);
  const { revision, draft } = readDraft(db, id);
  const sizes = draft.divisions.map(({ teams }) => teams.length);
  if (
    league.archived ||
    draft.partner ||
    draft.preset !== 'full' ||
    sizes.length !== 2 ||
    sizes[0] !== sizes[1] ||
    (sizes[0] !== 5 && sizes[0] !== 6)
  )
    return null;
  try {
    validateCalendarOptions({
      seed: draft.seed,
      preset: draft.preset,
      mode: draft.mode,
      openingDate: draft.openingDate || undefined,
      calendarTimeZone: readWorld(db).timeZone,
    });
  } catch {
    return null;
  }
  return {
    template: sizes[0] === 5 ? 'coastal' : 'continental',
    revision,
    mode: draft.mode,
    openingDate: draft.openingDate,
    preset: 'full',
  };
}
