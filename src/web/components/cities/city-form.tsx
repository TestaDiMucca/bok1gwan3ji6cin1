import { useState } from 'react';
import { FormPanel, SaveStatus } from '#components/management/forms';
import { useManagementWrite } from '#hooks/use-management';
import { managementCopy as copy } from '#copy/en/management';
import type { WorldCity } from '#models/management';
import type { WorldRegion } from '#models/world-enrichment';
import { CityFields } from './city-fields.tsx';
import { SkylineEditor } from './skyline-editor.tsx';
import { ParkManager } from './parks/manager.tsx';
import type { WorldPark } from '#models/park';
export function CityForm({
  city,
  parks,
  teams,
  point,
  regions,
  changed,
  saved,
  refresh,
}: {
  city?: WorldCity;
  parks: readonly WorldPark[];
  teams: readonly {
    id: string;
    name: string;
    parkId: string | null;
    revision: number;
    logoId: string | null;
    primaryColor: string;
    secondaryColor: string;
  }[];
  point?: { x: number; y: number };
  regions: readonly WorldRegion[];
  changed: (dirty: boolean) => void;
  saved: (id: string) => void;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const [population, setPopulation] = useState(city?.population ?? 100000);
  const path = '/api/manage/world/cities';
  const coordinates = point ?? city;
  return (
    <>
      <FormPanel
        note={cityCoordinates(coordinates)}
        change={() => changed(true)}
        submit={(data) => void saveCity(form.write, path, city, data, saved)}
        pending={form.pending}
        secondaryAction={
          <CityDeleteAction
            city={city}
            pending={form.pending}
            remove={(currentCity) => deleteCity(form.write, path, currentCity, saved)}
          />
        }
        status={<SaveStatus {...form} />}
      >
        <CityFormFields city={city} point={point} />
        <CityFields
          city={city}
          point={point}
          regions={regions}
          changed={() => changed(true)}
          populationChanged={setPopulation}
        />
        <SkylineEditor city={city} population={population} changed={() => changed(true)} />
      </FormPanel>
      {city && <ParkManager city={city} parks={parks} teams={teams} refresh={refresh} />}
    </>
  );
}

function cityCoordinates(coordinates?: { x: number; y: number }) {
  return coordinates ? copy.cityCoordinates(coordinates.x, coordinates.y) : undefined;
}

function CityDeleteAction({
  city,
  pending,
  remove,
}: {
  city?: WorldCity;
  pending: boolean;
  remove: (city: WorldCity) => Promise<void>;
}) {
  if (!city) return null;
  return (
    <button type="button" disabled={pending} onClick={() => void remove(city)}>
      {copy.deleteCity}
    </button>
  );
}

function CityFormFields({ city, point }: { city?: WorldCity; point?: { x: number; y: number } }) {
  return (
    <>
      <label>
        {copy.name}
        <input name="name" defaultValue={city?.name} required />
      </label>
      <input type="hidden" name="x" value={point?.x ?? city?.x ?? ''} />
      <input type="hidden" name="y" value={point?.y ?? city?.y ?? ''} />
    </>
  );
}

type ManagementWriter = ReturnType<typeof useManagementWrite>['write'];

async function saveCity(
  write: ManagementWriter,
  path: string,
  city: WorldCity | undefined,
  data: FormData,
  saved: (id: string) => void,
) {
  const input = Object.fromEntries(data);
  const result = await write<WorldCity>(city ? `${path}/${city.id}` : path, city ? 'PUT' : 'POST', {
    ...input,
    x: Number(input.x),
    y: Number(input.y),
    revision: city?.revision,
    population: Number(input.population),
    hostOverride: input.hostOverride === 'auto' ? null : input.hostOverride,
    localeInherited: data.get('localeInherited') === 'on',
    localeWeights: JSON.parse(String(input.localeWeights)),
    scene: JSON.parse(String(input.scene)),
    skyline: JSON.parse(String(input.skyline)),
  });
  if (result.ok) saved(result.result.id);
}

async function deleteCity(
  write: ManagementWriter,
  path: string,
  city: WorldCity,
  saved: (id: string) => void,
) {
  if (!window.confirm(copy.confirmRemove)) return;
  const result = await write(`${path}/${city.id}`, 'DELETE', { revision: city.revision });
  if (result.ok) saved('');
}
