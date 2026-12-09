import { useState } from 'react';
import { SelectField } from '#components/ui/controls';
import { cityCopy as copy } from '#copy/en/cities';
import { landscapeKinds, type CityLandscape, type WorldCity } from '#models/world-enrichment';
import { populationTier } from '#data/generation/city-regions';
import { CitySkyline, automaticSkyline } from './city-skyline.tsx';

export function SkylineEditor({
  city,
  population,
  changed,
}: {
  city?: WorldCity;
  population: number;
  changed: () => void;
}) {
  const cityId = city?.id ?? 'new-city';
  const tier = populationTier(population);
  const [automatic, setAutomatic] = useState(!city?.skyline);
  const [layout, setLayout] = useState<CityLandscape>(
    city?.skyline ?? automaticSkyline(cityId, tier),
  );
  const effective = automatic ? automaticSkyline(cityId, tier) : layout;
  return (
    <fieldset className="management-wide city-skyline-editor">
      <legend>{copy.skyline}</legend>
      <div className="city-hero city-skyline-preview">
        <CitySkyline cityId={cityId} tier={tier} skyline={effective} />
      </div>
      <label className="management-inline">
        <input
          type="checkbox"
          checked={automatic}
          onChange={(event) => {
            if (!event.target.checked) setLayout(effective);
            setAutomatic(event.target.checked);
            changed();
          }}
        />
        {copy.autoSkyline}
      </label>
      <div className="management-fields">
        {(['back', 'mid', 'front'] as const).map((slot) => (
          <SelectField
            key={slot}
            label={copy.layers[slot]}
            value={effective[slot]}
            disabled={automatic}
            onChange={(event) => {
              setLayout({ ...layout, [slot]: event.target.value as CityLandscape['back'] });
              changed();
            }}
          >
            {landscapeKinds.map((kind) => (
              <option key={kind} value={kind}>
                {copy.landscapes[kind]}
              </option>
            ))}
          </SelectField>
        ))}
      </div>
      <input name="skyline" type="hidden" value={JSON.stringify(automatic ? null : layout)} />
    </fieldset>
  );
}
