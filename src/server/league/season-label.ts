import { seasonAdjectives, seasonPlaces } from '#data/generation/season-names';
import { pick, randomFor } from '#helpers/generation/selection';
import type { SeasonLabel } from '#models/league/league';

interface SeasonNaming {
  readonly id: string;
  readonly number: number;
  readonly seed: number;
  readonly displayName?: string | null;
  readonly abbreviation?: string | null;
}

export function generateSeasonName(id: string, seed: number) {
  const random = randomFor(seed, `${id}/season-name`);
  const adjective = pick(seasonAdjectives, random);
  const place = pick(seasonPlaces, random);
  return { name: `${adjective} ${place} Series`, abbreviation: `${adjective[0]}${place[0]}S` };
}

export function seasonLabel({
  id,
  seed,
  number,
  displayName,
  abbreviation,
}: SeasonNaming): SeasonLabel {
  if (displayName && abbreviation) return { number, name: displayName, abbreviation };
  return { number, ...generateSeasonName(id, seed) };
}
