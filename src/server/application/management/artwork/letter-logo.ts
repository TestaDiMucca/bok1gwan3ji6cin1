import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { letterForTeam, letterLogoPrefix } from '#helpers/letter-logo';

export function defaultLetterLogo(db: DatabaseSync, name: string): string | null {
  const letter = letterForTeam(name);
  if (!letter) return null;
  const id = `${letterLogoPrefix}${letter}`;
  if (!db.prepare('SELECT 1 FROM artwork WHERE id=?').get(id)) {
    const svg = readFileSync(
      new URL(`../../../../../assets/defaults/logos/letters/${letter}.svg`, import.meta.url),
      'utf8',
    );
    db.prepare("INSERT INTO artwork(id,kind,svg,name,colors,bytes) VALUES(?,'logo',?,?,?,?)").run(
      id,
      svg,
      `Letter ${letter.toUpperCase()}`,
      '[]',
      Buffer.byteLength(svg),
    );
  }
  return id;
}
