import { useState } from 'react';
import { distributeLocaleGroupWeight, groupLocaleWeights } from '#helpers/generation/locale-groups';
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
  const groups = groupLocaleWeights(value.weights);
  const [maximum] = useState(() => Math.max(1, ...groups.map(({ weight }) => weight)));
  return (
    <div className="city-locale-fields">
      {groups.map(({ id, locales, weight }) => (
        <label key={id}>
          <span>{managementCopy.generationLocaleGroups[id]}</span>
          <input
            aria-label={managementCopy.generationLocaleGroups[id]}
            type="range"
            min={0}
            max={Math.max(maximum, weight)}
            step="any"
            disabled={disabled}
            value={weight}
            onChange={(event) =>
              change({
                version: 1,
                weights: distributeLocaleGroupWeight(
                  value.weights,
                  locales,
                  event.target.valueAsNumber,
                ),
              })
            }
          />
        </label>
      ))}
    </div>
  );
}
