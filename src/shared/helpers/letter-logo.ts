export const letterLogoPrefix = 'default-letter-';

export function letterForTeam(name: string): string | undefined {
  const letter = name.trim().charAt(0).toLowerCase();
  return /^[a-z]$/.test(letter) ? letter : undefined;
}

export function isLetterLogo(id: string | null | undefined): boolean {
  return Boolean(id && /^default-letter-[a-z]$/.test(id));
}
