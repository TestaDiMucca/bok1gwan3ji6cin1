import { baseballCopy } from '#copy/en/baseball/baseball';
import type { BattingSide } from '#models/game-result';

export function InningTag({ batting, inning }: { batting: BattingSide; inning: number }) {
  return (
    <span className="inning-tag" role="img" aria-label={baseballCopy.halfInning(batting, inning)}>
      {baseballCopy.halfInningShort(batting, inning)}
    </span>
  );
}
