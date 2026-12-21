import anyAscii from 'any-ascii';
import type { DatabaseSync } from 'node:sqlite';
import type { Birthplace } from '#models/birthplace';
import { displayPlayerName } from './display-name.ts';

interface DirectoryIdentity {
  readonly name?: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly position?: string;
  readonly hometown?: string;
  readonly birthplace?: Birthplace;
}

export function refreshPlayerDirectoryKeys(
  db: DatabaseSync,
  id: string,
  role: 'batter' | 'pitcher',
  profile: DirectoryIdentity,
) {
  const visible = displayPlayerName({
    ...profile,
    name: profile.name ?? [profile.firstName, profile.lastName].filter(Boolean).join(' '),
  });
  const displayName = visible.name.trim();
  const surname = visible.lastName?.trim() || displayName.split(/\s+/).at(-1) || '';
  const surnameSort = anyAscii(surname).toUpperCase();
  const first = surnameSort[0] ?? '#';
  const hometown =
    profile.hometown ?? (profile.birthplace?.kind === 'city' ? profile.birthplace.cityId : null);
  db.prepare(
    `UPDATE players SET surname_sort=?,surname_initial=?,name_sort=?,primary_position=?,hometown_id=?
     WHERE id=?`,
  ).run(
    surnameSort,
    /[A-Z]/.test(first) ? first : '#',
    anyAscii(displayName).toUpperCase(),
    role === 'pitcher' ? 'P' : (profile.position ?? null),
    hometown ?? null,
    id,
  );
}
