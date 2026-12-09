import { useId, type CSSProperties } from 'react';

export function PalettePicker<Key extends string>({
  legend,
  tones,
  labels,
  selected,
  change,
}: {
  legend: string;
  tones: Readonly<Record<Key, readonly [string, string]>>;
  labels: Readonly<Record<Key, string>>;
  selected: Key;
  change: (key: Key) => void;
}) {
  const name = useId();
  return (
    <fieldset className="portrait-fieldset">
      <legend>{legend}</legend>
      <div className="portrait-swatches">
        {(Object.keys(tones) as Key[]).map((key) => (
          <label key={key} title={labels[key]}>
            <input
              type="radio"
              name={name}
              aria-label={labels[key]}
              checked={selected === key}
              onChange={() => change(key)}
            />
            <span
              aria-hidden="true"
              style={
                {
                  '--swatch-light': tones[key][0],
                  '--swatch-shade': tones[key][1],
                } as CSSProperties
              }
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
