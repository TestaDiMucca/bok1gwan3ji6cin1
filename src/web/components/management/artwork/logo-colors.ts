import { complementaryClubColor } from '#data/generation/club-colors';

export function suggestedClubColors(colors: readonly string[]) {
  const [primaryColor = '#000000', secondary] = colors;
  return { primaryColor, secondaryColor: secondary ?? complementaryClubColor(primaryColor) };
}
