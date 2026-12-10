import { useState } from 'react';
import { generationLocales } from '#models/generation-locales';
import type { LocaleWeights } from '#models/world-enrichment';
import { managementCopy } from '#copy/en/management';

export function DemographicSliders({
  value,
  disabled,
  change,
}: {
  value: LocaleWeights;
  disabled?: boolean;
  change: (next: LocaleWeights) => void;
}) {
  const [maximum] = useState(() => Math.max(1, ...Object.values(value.weights)));
  return (
    <div className="city-locale-fields">
      {generationLocales.map((locale) => (
        <label key={locale}>
          <span>{managementCopy.generationLocales[locale]}</span>
          <input
            aria-label={managementCopy.generationLocales[locale]}
            type="range"
            min={0}
            max={Math.max(maximum, value.weights[locale])}
            step="any"
            disabled={disabled}
            value={value.weights[locale]}
            onChange={(event) =>
              change({
                version: 1,
                weights: { ...value.weights, [locale]: event.target.valueAsNumber },
              })
            }
          />
        </label>
      ))}
    </div>
  );
}
