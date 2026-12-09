import type { CSSProperties } from 'react';
import type { ExhibitionTeam } from '#models/exhibition';

const colorPattern = /^#[0-9a-f]{6}$/i;

export function teamLabelColors({
  primaryColor,
  secondaryColor,
}: Pick<ExhibitionTeam, 'primaryColor' | 'secondaryColor'>): CSSProperties | undefined {
  if (!primaryColor || !colorPattern.test(primaryColor)) return;
  const channels = [1, 3, 5].map((start) => {
    const value = Number.parseInt(primaryColor.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  return {
    backgroundColor: primaryColor,
    color: luminance > 0.179 ? 'var(--scorebug-ink-dark)' : 'var(--scorebug-ink-light)',
    '--scorebug-club-trim':
      secondaryColor && colorPattern.test(secondaryColor) ? secondaryColor : undefined,
  } as CSSProperties;
}
