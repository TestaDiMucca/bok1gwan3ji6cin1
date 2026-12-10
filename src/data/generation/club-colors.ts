import type { Random } from '#helpers/random';
import { randomInteger } from '#helpers/generation/selection';

export function generateClubColors(random: Random) {
  const hue = randomInteger(random, 0, 359);
  const complement = (hue + randomInteger(random, 150, 210)) % 360;
  return {
    primaryColor: hslHex(hue, randomInteger(random, 46, 68), randomInteger(random, 26, 37)),
    secondaryColor: hslHex(
      complement,
      randomInteger(random, 48, 77),
      randomInteger(random, 67, 80),
    ),
  };
}

function hslHex(hue: number, saturation: number, lightness: number) {
  const light = lightness / 100;
  const chroma = (saturation / 100) * Math.min(light, 1 - light);
  function channel(offset: number) {
    const sector = (offset + hue / 30) % 12;
    const value = light - chroma * Math.max(-1, Math.min(sector - 3, 9 - sector, 1));
    return Math.round(255 * value)
      .toString(16)
      .padStart(2, '0');
  }
  return '#' + [0, 8, 4].map(channel).join('');
}

export function complementaryClubColor(primary: string) {
  const channels = primary
    .slice(1)
    .match(/../g)
    ?.map((part) => parseInt(part, 16) / 255) ?? [0, 0, 0];
  const [r, g, b] = channels;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    delta = max - min;
  if (delta < 0.05) return max > 0.5 ? '#000000' : '#ffffff';
  const hue = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return hslHex((hue * 60 + 540) % 360, 62, 74);
}
