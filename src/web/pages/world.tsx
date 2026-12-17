import { MapCityPopover } from '#components/management/worlds/map-city-popover';
import { WorldPlaybackSettings } from '#components/management/worlds/playback-settings';
import { RegionSettings } from '#components/management/worlds/region-settings';
import { WorldSaveProvider, useWorldSaveSection } from '#components/management/worlds/world-save';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { InstallationPanel } from '#components/management/worlds/world-admin';
import { worldCopy } from '#copy/en/worlds';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { WorldMap } from '#components/cities/world-map';
import { IdentityMark } from '#components/portraits/appearance';
import { cityCopy } from '#copy/en/cities';
import '#styles/cities.css';
import {
  EditPrompt,
  FormPanel,
  ManagementPage,
  ReadStatus,
  SaveStatus,
} from '#components/management/forms';
import { SelectField } from '#components/ui/controls';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead, useManagementWrite, useUnsavedEdits } from '#hooks/use-management';
import type { WorldCity, WorldSettings } from '#models/management';
import { regionIds, type RegionId, type WorldRegion } from '#models/world-enrichment';
import { EntityAdminMenu } from '#components/management/entity-admin-menu';
import { CityHostBadge } from '#components/cities/city-host-badge';

type WorldData = WorldSettings & {
  cities: WorldCity[];
  clubs: {
    id: string;
    name: string;
    cityId: string;
    leagueId: string;
    color: string;
    logoId: string | null;
    secondaryColor: string;
  }[];
};

export function WorldPage({ editing = false }: { editing?: boolean }) {
  const read = useManagementRead<WorldData>(editing ? '/api/manage/world' : '/api/world');
  return (
    <ManagementPage
      title={editing ? copy.world : (read.data?.name ?? copy.geography)}
      breadcrumbCurrent={editing ? copy.world : copy.geography}
      showLinks={editing}
      titleLeading={
        !editing ? <EntityAdminMenu editTo="/manage/world" entity={copy.world} /> : null
      }
    >
      {!read.data ? (
        <ReadStatus error={read.error} retry={read.refresh} />
      ) : editing ? (
        <WorldEditor world={read.data} refresh={read.refresh} />
      ) : (
        <WorldView world={read.data} />
      )}
    </ManagementPage>
  );
}

function WorldView({ world }: { world: WorldData }) {
  const [region, setRegion] = useState<RegionId | ''>('');
  const [hasClubs, setHasClubs] = useState(false);
  const navigate = useNavigate();
  const cityIdsWithClubs = new Set(world.clubs.map(({ cityId }) => cityId));
  const clubsByCity = new Map<string, WorldData['clubs']>();
  for (const club of world.clubs) {
    const clubs = clubsByCity.get(club.cityId) ?? [];
    clubs.push(club);
    clubsByCity.set(club.cityId, clubs);
  }
  const cities = world.cities.filter(
    (city) => (!region || city.region === region) && (!hasClubs || cityIdsWithClubs.has(city.id)),
  );
  return (
    <section className="league-panel" aria-label={copy.geography}>
      <RegionFilter
        regions={world.regions}
        value={region}
        change={setRegion}
        hasClubs={hasClubs}
        changeHasClubs={setHasClubs}
      />
      <WorldMap
        cities={cities}
        map={world.map}
        select={({ id }) => void navigate(`/cities/${encodeURIComponent(id)}`)}
        tooltip={(city) => {
          const clubs = clubsByCity.get(city.id);
          if (!clubs?.length) return null;
          return (
            <ul className="world-map-hover-teams" aria-label={cityCopy.teamsInCity}>
              {clubs.map((club) => (
                <li key={club.id}>
                  <IdentityMark
                    kind="club"
                    identity={{
                      logoId: club.logoId,
                      primaryColor: club.color,
                      secondaryColor: club.secondaryColor,
                    }}
                  />
                  <span>{club.name}</span>
                </li>
              ))}
            </ul>
          );
        }}
      />
      <AccordionGroup>
        <AccordionSection title={cityCopy.cityList}>
          <ul className="world-city-list">
            {cities.map((city) => (
              <li key={city.id}>
                <Link to={`/cities/${encodeURIComponent(city.id)}`}>{city.name}</Link>
                <span>{city.population.toLocaleString('en')}</span>
                <span>
                  <CityHostBadge tier={city.hostTier} />
                </span>
                <span>
                  {cityCopy.clubCount(
                    world.clubs.filter(({ cityId }) => cityId === city.id).length,
                  )}
                </span>
              </li>
            ))}
          </ul>
        </AccordionSection>
      </AccordionGroup>
    </section>
  );
}

function WorldEditor({ world, refresh }: { world: WorldData; refresh: () => void }) {
  const [region, setRegion] = useState<RegionId | ''>('');
  const cities = region ? world.cities.filter((city) => city.region === region) : world.cities;
  const [mapAction, setMapAction] = useState<{
    x: number;
    y: number;
    left: number;
    top: number;
    city?: WorldCity;
  }>();
  const [placementInvalid, setPlacementInvalid] = useState(false);
  const changes = useUnsavedEdits();
  const navigate = useNavigate();
  function select(city: WorldCity, anchor: { left: number; top: number }) {
    setPlacementInvalid(false);
    setMapAction({ x: city.x, y: city.y, ...anchor, city });
  }
  function chooseMapPoint(x: number, y: number, anchor: { left: number; top: number }) {
    setPlacementInvalid(false);
    setMapAction({ x, y, ...anchor });
  }
  function startNewCity() {
    if (mapAction?.city)
      void navigate(`/manage/world/cities/${encodeURIComponent(mapAction.city.id)}`);
    else if (mapAction) void navigate(`/manage/world/cities/new?x=${mapAction.x}&y=${mapAction.y}`);
  }
  function moveCity(id: string) {
    if (id && mapAction)
      void navigate(
        `/manage/world/cities/${encodeURIComponent(id)}?x=${mapAction.x}&y=${mapAction.y}`,
      );
  }
  return (
    <WorldSaveProvider mark={changes.mark} dirty={changes.dirty}>
      <EditPrompt blocker={changes.blocker} />
      <InstallationPanel currentOnly />
      <WorldSettingsForm
        key={world.revision}
        world={world}
        changed={(dirty) => changes.mark('world', dirty)}
        refresh={refresh}
      />
      <section className="league-panel management-panel">
        <h2>{copy.geography}</h2>
        <RegionFilter regions={world.regions} value={region} change={setRegion} />
        <WorldMap
          cities={cities}
          map={world.map}
          select={select}
          invalid={() => setPlacementInvalid(true)}
          place={chooseMapPoint}
          previewPoint={mapAction}
        >
          {mapAction && (
            <MapCityPopover
              key={`${mapAction.city?.id ?? 'new'}:${mapAction.x},${mapAction.y}`}
              point={mapAction}
              cities={world.cities}
              city={mapAction.city}
              close={() => setMapAction(undefined)}
              fullSetup={startNewCity}
              move={moveCity}
              created={() => {
                setMapAction(undefined);
                refresh();
              }}
            />
          )}
        </WorldMap>
        <AccordionGroup>
          <AccordionSection title={cityCopy.cityList}>
            <ul className="world-city-list">
              {cities.map((city) => (
                <li key={city.id}>
                  <Link to={`/manage/world/cities/${encodeURIComponent(city.id)}`}>
                    {city.name}
                  </Link>
                  <span>{city.population.toLocaleString('en')}</span>
                  <span>{cityCopy.tiers[city.hostTier]}</span>
                  <span>
                    {cityCopy.clubCount(
                      world.clubs.filter(({ cityId }) => cityId === city.id).length,
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </AccordionSection>
        </AccordionGroup>
        {placementInvalid && (
          <p role="status" className="management-subtext">
            {copy.placementInvalid}
          </p>
        )}
      </section>
      <RegionSettings regions={world.regions ?? []} refresh={refresh} />
      <WorldPlaybackSettings mark={changes.mark} />
    </WorldSaveProvider>
  );
}

function RegionFilter({
  regions,
  value,
  change,
  hasClubs,
  changeHasClubs,
}: {
  regions?: readonly WorldRegion[];
  value: RegionId | '';
  change: (value: RegionId | '') => void;
  hasClubs?: boolean;
  changeHasClubs?: (value: boolean) => void;
}) {
  return (
    <div className="world-region-filter">
      <SelectField
        label={cityCopy.region}
        value={value}
        onChange={(event) => change(event.target.value as RegionId | '')}
      >
        <option value="">{cityCopy.allRegions}</option>
        {regionIds.map((id) => (
          <option key={id} value={id}>
            {regions?.find((region) => region.id === id)?.name ?? cityCopy.regions[id]}
          </option>
        ))}
      </SelectField>
      {changeHasClubs && (
        <label>
          <input
            type="checkbox"
            checked={hasClubs}
            onChange={(event) => changeHasClubs(event.target.checked)}
          />
          {cityCopy.hasClubs}
        </label>
      )}
    </div>
  );
}

function WorldSettingsForm({
  world,
  changed,
  refresh,
}: {
  world: WorldData;
  changed: (dirty: boolean) => void;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const ref = useRef<HTMLFormElement>(null);
  async function submit(data: FormData) {
    const result = await form.write('/api/manage/world', 'PUT', {
      name: data.get('name'),
      abroadShare: Number(data.get('abroadShare')) / 100,
      revision: world.revision,
    });
    if (result.ok) {
      changed(false);
      refresh();
    }
    return result.ok;
  }
  const worldSave = useWorldSaveSection('world', {
    validate: () => !form.pending && Boolean(ref.current?.reportValidity()),
    prepare: () => {
      const data = new FormData(ref.current!);
      return () => submit(data);
    },
  });
  return (
    <FormPanel
      title={cityCopy.worldSettings}
      formRef={ref}
      hideActions
      submit={(data) => void submit(data)}
      change={() => changed(true)}
      pending={form.pending || worldSave?.pending}
      status={<SaveStatus {...form} />}
    >
      <label>
        {copy.name}
        <input name="name" defaultValue={world.name} required />
      </label>
      <label>
        {worldCopy.abroad}
        <input
          name="abroadShare"
          type="number"
          min={0}
          max={100}
          step={1}
          defaultValue={Math.round((world.abroadShare ?? 0.3) * 100)}
          required
        />
      </label>
    </FormPanel>
  );
}
