import type { ParkWallHeights } from '#models/park';
import { invalid, object } from '#server/application/management/errors';

export function parseWallHeights(input: unknown): ParkWallHeights | undefined {
  if (input === undefined) return undefined;
  const row = object(input);
  function height(key: keyof ParkWallHeights) {
    const value = row[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 1 || value > 60)
      invalid('Wall heights must be from 1 to 60 feet.');
    return value;
  }
  return {
    leftField: height('leftField'),
    centerField: height('centerField'),
    rightField: height('rightField'),
  };
}
