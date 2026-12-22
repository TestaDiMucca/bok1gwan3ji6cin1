import { statsCopy } from '#copy/en/statistics';

export function ProvisionalMark() {
  return (
    <sup title={statsCopy.provisional} aria-label={statsCopy.provisional}>
      *
    </sup>
  );
}
