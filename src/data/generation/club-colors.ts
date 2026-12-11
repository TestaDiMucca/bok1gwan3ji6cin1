import { colord, extend } from 'colord';
import harmonies from 'colord/plugins/harmonies';
import a11y from 'colord/plugins/a11y';
import type { Random } from '#helpers/random';
import { randomInteger } from '#helpers/generation/selection';

extend([harmonies, a11y]);

export function generateClubColors(random: Random) {
  let primary = colord({
    h: randomInteger(random, 0, 359),
    s: randomInteger(random, 46, 68),
    l: randomInteger(random, 26, 37),
  });
  const harmony = random() < 0.5 ? 'complementary' : 'split-complementary';
  const partnerHue = primary.harmonies(harmony)[1].toHsl().h;
  let secondary = colord({
    h: partnerHue,
    s: randomInteger(random, 48, 77),
    l: randomInteger(random, 67, 80),
  });
  // Keep the secondary readable against the primary.
  while (secondary.contrast(primary) < 4.5 && secondary.toHsl().l < 85)
    secondary = secondary.lighten(0.02);
  while (secondary.contrast(primary) < 4.5 && primary.toHsl().l > 12)
    primary = primary.darken(0.02);
  return { primaryColor: primary.toHex(), secondaryColor: secondary.toHex() };
}

export function complementaryClubColor(primary: string) {
  const base = colord(primary);
  if (base.toHsl().s < 5) return base.isLight() ? '#000000' : '#ffffff';
  return colord({ h: base.rotate(180).toHsl().h, s: 62, l: 74 }).toHex();
}
