import { useState } from 'react';
import { SelectField } from '#components/ui/controls';
import { InterestSelect } from './interest-select.tsx';
import { cityCopy as copy } from '#copy/en/cities';
import { managementCopy } from '#copy/en/management';
import {
  regionForCoordinates,
  defaultLocaleWeights,
  populationTier,
} from '#data/generation/city-regions';
import { cityTiers, type WorldCity, type WeightedInterest } from '#models/world-enrichment';
import type { InterestOption } from '#models/world-enrichment';
import { generationLocales } from '#models/generation-locales';
import { useManagementRead } from '#hooks/use-management';

function cityFieldDefaults(city?: WorldCity, point?: { x: number; y: number }) {
  const coordinates = point ?? city;
  return {
    region: coordinates
      ? regionForCoordinates(coordinates.x, coordinates.y)
      : ('northWest' as const),
    initialPopulation: city?.population ?? 250000,
  };
}

export function CityFields({
  city,
  point,
  changed,
  populationChanged,
}: {
  city?: WorldCity;
  point?: { x: number; y: number };
  changed: () => void;
  populationChanged?: (value: number) => void;
}) {
  const catalog = useManagementRead<InterestOption[]>('/api/interests');
  const names = new Map(catalog.data?.map(({ id, name }) => [id, name]));
  const { region, initialPopulation } = cityFieldDefaults(city, point);
  const [population, setPopulation] = useState(initialPopulation);
  const [inherited, setInherited] = useState(city?.localeInherited ?? true);
  const [weights, setWeights] = useState(city?.localeWeights ?? defaultLocaleWeights(region));
  const [scene, setScene] = useState<readonly WeightedInterest[]>(
    city?.scene ?? [{ id: 'music', weight: 1 }],
  );
  const effective = inherited ? defaultLocaleWeights(region, city?.mixed) : weights;
  return (
    <>
      <label>
        {copy.population}
        <input
          name="population"
          type="number"
          min={1}
          max={1000000000}
          step={1}
          required
          value={population}
          onChange={(event) => {
            setPopulation(event.target.valueAsNumber);
            populationChanged?.(event.target.valueAsNumber);
          }}
        />
      </label>
      <p className="management-subtext">
        {copy.classifications[populationTier(population)]} ·{' '}
        {copy.tiers[populationTier(population)]} · {copy.regions[region]}
      </p>
      <SelectField
        label={copy.override}
        name="hostOverride"
        defaultValue={city?.hostOverride ?? 'auto'}
      >
        <option value="auto">{copy.automatic}</option>
        {cityTiers.map((tier) => (
          <option value={tier} key={tier}>
            {copy.tiers[tier]}
          </option>
        ))}
      </SelectField>
      <fieldset className="management-wide">
        <legend>{copy.scene}</legend>
        <p className="management-subtext">{copy.sceneHelp}</p>
        <InterestSelect
          name="sceneKeys"
          label={copy.scene}
          value={scene.map(({ id }) => id)}
          change={(ids) => {
            setScene(ids.map((id) => scene.find((item) => item.id === id) ?? { id, weight: 1 }));
            changed();
          }}
        />
        <div className="management-fields">
          {scene.map(({ id, weight }) => (
            <label key={id}>
              {names.get(id) ?? id} · {copy.weight}
              <input
                aria-label={`${names.get(id) ?? id} ${copy.weight}`}
                type="number"
                min={0.0001}
                step={0.0001}
                required
                value={Number(weight.toFixed(4))}
                onChange={(event) =>
                  setScene(
                    scene.map((item) =>
                      item.id === id
                        ? { id, weight: Number(event.target.valueAsNumber.toFixed(4)) }
                        : item,
                    ),
                  )
                }
              />
            </label>
          ))}
        </div>
        <input type="hidden" name="scene" value={JSON.stringify(scene)} />
      </fieldset>
      <fieldset className="management-wide">
        <legend>{copy.localeMix}</legend>
        <label className="management-inline">
          <input
            name="localeInherited"
            type="checkbox"
            checked={inherited}
            onChange={(event) => setInherited(event.target.checked)}
          />
          {copy.inherited}
        </label>
        <p className="management-subtext">{copy.localeHelp}</p>
        <div className="city-locale-fields">
          {generationLocales.map((locale) => (
            <label key={locale}>
              {managementCopy.generationLocales[locale]}
              <input
                type="number"
                min={0}
                step="any"
                required
                disabled={inherited}
                value={Number(effective.weights[locale].toFixed(4))}
                onChange={(event) =>
                  setWeights({
                    version: 1,
                    weights: {
                      ...weights.weights,
                      [locale]: Number(event.target.valueAsNumber.toFixed(4)),
                    },
                  })
                }
              />
            </label>
          ))}
        </div>
        <input type="hidden" name="localeWeights" value={JSON.stringify(effective)} />
      </fieldset>
    </>
  );
}
