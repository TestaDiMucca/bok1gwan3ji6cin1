export function formatRate(value: number | null): string {
  return value === null ? '–' : value.toFixed(3).replace(/^0\./, '.');
}

export function battingAverage({ hits, atBats }: { hits: number; atBats: number }): number | null {
  return atBats > 0 ? hits / atBats : null;
}

interface OnBaseLine {
  readonly hits: number;
  readonly walks: number;
  readonly atBats: number;
  readonly hitByPitch?: number | null;
  readonly sacrificeFlies?: number | null;
}

export function onBasePercentage({
  hits,
  walks,
  atBats,
  hitByPitch = 0,
  sacrificeFlies = 0,
}: OnBaseLine): number | null {
  if (hitByPitch === null || sacrificeFlies === null) return null;
  const opportunities = atBats + walks + hitByPitch + sacrificeFlies;
  return opportunities > 0 ? (hits + walks + hitByPitch) / opportunities : null;
}

export function onBasePlusSlugging(
  line: OnBaseLine,
  totalBases: number | null | undefined,
): number | null {
  const onBase = onBasePercentage(line);
  const slugging = sluggingPercentage(totalBases, line.atBats);
  return onBase !== null && slugging !== null ? onBase + slugging : null;
}

export function sluggingPercentage(
  totalBases: number | null | undefined,
  atBats: number,
): number | null {
  return totalBases != null && atBats > 0 ? totalBases / atBats : null;
}

export function earnedRunAverage({
  earnedRuns,
  outs,
}: {
  earnedRuns?: number | null;
  outs: number;
}): number | null {
  return earnedRuns != null && outs > 0 ? (earnedRuns * 27) / outs : null;
}

export function whip({
  hits,
  walks,
  outs,
}: {
  hits: number;
  walks: number;
  outs: number;
}): number | null {
  return outs > 0 ? ((hits + walks) * 3) / outs : null;
}

export function formatInnings(outs: number): string {
  return `${Math.floor(outs / 3)}.${outs % 3}`;
}
