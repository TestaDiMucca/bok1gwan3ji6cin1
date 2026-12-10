import { adminCopy as copy } from '#copy/en/admin';
import { playbackLimits, type PlaybackPacing } from '#models/admin';

export function PlaybackDelayField({
  field,
  value,
  global,
}: {
  field: keyof PlaybackPacing;
  value: number | null;
  global?: number;
}) {
  const { min, max } = playbackLimits[field];
  const step = field === 'leaguePitchMs' || field === 'exhibitionPitchMs' ? 0.1 : 1;
  return (
    <label>
      {copy.pacing[field]}
      <input
        name={field}
        type="number"
        step={step}
        min={min / 1000}
        max={max / 1000}
        defaultValue={value === null ? '' : Math.max(min, value) / 1000}
        placeholder={
          global === undefined ? undefined : copy.inheritedDelay(Math.max(min, global) / 1000)
        }
        required={global === undefined}
      />
    </label>
  );
}
