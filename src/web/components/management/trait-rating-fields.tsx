import { traitScale, traitScore } from '#helpers/trait-scale';

export interface TraitRatingField<K extends string = string> {
  readonly key: K;
  readonly label: string;
}

export function TraitRatingFields<K extends string>({
  legend,
  description,
  fields,
  values,
  namePrefix,
  change,
}: {
  legend: string;
  description?: string;
  fields: readonly TraitRatingField<K>[];
  values?: Readonly<Partial<Record<K, number>>>;
  namePrefix?: string;
  change?: (key: K, score: number) => void;
}) {
  return (
    <fieldset className="management-fields">
      <legend>{legend}</legend>
      {description && <p className="management-wide management-subtext">{description}</p>}
      {fields.map(({ key, label }) => {
        const score = traitScore(values?.[key]);
        return (
          <label key={key}>
            {label}
            <input
              {...(namePrefix && { name: `${namePrefix}.${key}` })}
              type="number"
              min={traitScale.minimum}
              max={traitScale.maximum}
              step="0.01"
              {...(change
                ? {
                    value: score,
                    onChange: (event) => change(key, event.target.valueAsNumber),
                  }
                : { defaultValue: score })}
            />
          </label>
        );
      })}
    </fieldset>
  );
}
