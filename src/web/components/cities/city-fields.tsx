import { useState } from 'react';
import { SelectField } from '#components/ui/controls';
import { InterestSelect } from './interest-select.tsx';
import { cityCopy as copy } from '#copy/en/cities';
import { regionAtPoint, defaultLocaleWeights, populationTier } from '#data/generation/city-regions';
import {
  cityTiers,
  type WorldCity,
  type WorldRegion,
  type WeightedInterest,
} from '#models/world-enrichment';
import type { InterestOption } from '#models/world-enrichment';
import { useManagementRead } from '#hooks/use-management';
import { ReadStatus } from '#components/management/forms';
import { DemographicSliders } from './demographics/demographic-sliders.tsx';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';
import { Star } from 'lucide-react';

function cityFieldDefaults(
  regions: readonly WorldRegion[],
  city?: WorldCity,
  point?: { x: number; y: number },
) {
  const coordinates = point ?? city;
  return {
    region: coordinates
      ? regionAtPoint(coordinates.x, coordinates.y, regions)
      : (regions[0]?.id ?? 'northWest'),
    initialPopulation: city?.population ?? 100000,
  };
}

export function CityFields({
  city,
  point,
  regions,
  changed,
  populationChanged,
}: {
  city?: WorldCity;
  point?: { x: number; y: number };
  regions: readonly WorldRegion[];
  changed: () => void;
  populationChanged?: (value: number) => void;
}) {
  const catalog = useManagementRead<InterestOption[]>('/api/interests');
  const names = new Map(catalog.data?.map(({ id, name }) => [id, name]));
  const { region, initialPopulation } = cityFieldDefaults(regions, city, point);
  const [population, setPopulation] = useState(initialPopulation);
  const [inherited, setInherited] = useState(city?.localeInherited ?? true);
  const regional = regions.find((item) => item.id === region)!;
  const [weights, setWeights] = useState(
    city?.localeWeights ?? defaultLocaleWeights(region, false, regional.localeWeights),
  );
  const [scene, setScene] = useState<readonly WeightedInterest[]>(
    city?.scene ?? [{ id: 'music', weight: 1 }],
  );
  const effective = inherited
    ? defaultLocaleWeights(region, city?.mixed, regional.localeWeights)
    : weights;
  return (
    <>
      <label>
        <TooltipScope>
          <FieldTooltip label={copy.population} text={copy.populationHelp} />
        </TooltipScope>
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
        {copy.tiers[populationTier(population)]} · {regional.name}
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
        {catalog.data ? (
          <InterestSelect
            interests={catalog.data}
            name="sceneKeys"
            label={copy.scene}
            value={scene.map(({ id }) => id)}
            change={(ids) => {
              setScene(ids.map((id) => scene.find((item) => item.id === id) ?? { id, weight: 1 }));
              changed();
            }}
          />
        ) : (
          <ReadStatus error={catalog.error} retry={catalog.refresh} />
        )}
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
        <legend>
          {copy.localeMix}{' '}
          {city?.mixed && (
            <TooltipScope>
              <FieldTooltip label={copy.mixed} text={copy.mixedHelp}>
                <span tabIndex={0} aria-label={copy.mixed}>
                  <Star size={15} fill="currentColor" aria-hidden="true" />
                </span>
              </FieldTooltip>
            </TooltipScope>
          )}
        </legend>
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
        <DemographicSliders value={effective} disabled={inherited} change={setWeights} />
        <input type="hidden" name="localeWeights" value={JSON.stringify(effective)} />
      </fieldset>
    </>
  );
}
