import { worldFetch } from '#api/world-scope';
import { HonorsSection } from '#components/coaching/honors';
import { usePollingRead } from '#hooks/use-polling-read';
import { PollingNotice } from '#components/league/polling-notice';
import { TransitLegend, TransitOverlay } from '#components/cities/transit-overlay';
import { CivicMapOverlay } from '#components/civic/civic-map-overlay';
import type { CivicMapFigure } from '#models/world/civic';
import { civicCopy } from '#copy/en/civic';
import type { RailMapData } from '#models/world/rail';
import { railCopy } from '#copy/en/rail';
import { WorldManagementNavigation } from '#components/management/worlds/world-management-navigation';
import { MapCityPopover } from '#components/management/worlds/map-city-popover';
import { WorldPlaybackSettings } from '#components/management/worlds/playback-settings';
import { RegionSettings } from '#components/management/worlds/region-settings';
import { WorldSaveProvider, useWorldSaveSection } from '#components/management/worlds/world-save';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { InstallationPanel } from '#components/management/worlds/world-admin';
import { worldCopy } from '#copy/en/worlds';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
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
  FieldError,
} from '#components/management/forms';
import { FilterBar, SelectField, SwitchField } from '#components/ui/controls';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead, useManagementWrite, useUnsavedEdits } from '#hooks/use-management';
import type { WorldCity, WorldSettings } from '#models/management';
import { regionIds, type RegionId, type WorldRegion } from '#models/world-enrichment';
import { RegionOverlay } from '#components/cities/region-overlay';
import { EntityAdminMenu } from '#components/management/entity-admin-menu';
import { CityHostBadge } from '#components/cities/city-host-badge';
import { TabBlock } from '#components/layout/tab-block';
import { CivicPortrait } from '#components/civic/civic-portrait';
import { useUrlTab } from '#hooks/use-url-tab';
import { mapWidth, mapHeight, onLand } from '#helpers/world-map';

type WorldData = Pick<WorldSettings, 'name' | 'timeZone'> &
  Partial<WorldSettings> & {
    cities: WorldCity[];
    businessCounts?: Record<string, number>;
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
      {editing && <WorldManagementNavigation active="settings" />}
      {!read.data ? (
        <ReadStatus error={read.error} retry={read.refresh} />
      ) : editing ? (
        <WorldEditor world={read.data} refresh={read.refresh} />
      ) : (
        <>
          <WorldView world={read.data} />
          <HonorsSection />
        </>
      )}
    </ManagementPage>
  );
}

function WorldView({ world }: { world: WorldData }) {
  const [region, setRegion] = useState<RegionId | ''>('');
  const [hasClubs, setHasClubs] = useState(false);
  const [query] = useSearchParams();
  const [showTransit, setShowTransit] = useState(query.get('transit') === '1');
  const [showCivic, setShowCivic] = useState(false);
  const [showBorders, setShowBorders] = useState(false);
  const [search, setSearch] = useState('');
  const [tab] = useUrlTab<'map' | 'cities' | 'civic'>('tab', 'map', [
    { id: 'map' },
    { id: 'cities' },
    { id: 'civic' },
  ]);
  const readTransit = useCallback(
    async (signal: AbortSignal) => {
      if (!showTransit) return null;
      const response = await worldFetch('/api/world/rail', { signal });
      if (!response.ok) throw new Error(railCopy.title);
      return (await response.json()) as RailMapData;
    },
    [showTransit],
  );
  const transitRead = usePollingRead(readTransit, 30000, true);
  const { result: transit, retry: retryTransit } = transitRead;
  const rail = showTransit && transit.status === 'ready' ? transit.value : null;
  const readCivic = useCallback(
    async (signal: AbortSignal) => {
      if (!showCivic && tab !== 'civic') return null;
      const response = await worldFetch('/api/world/civic', { signal });
      if (!response.ok) throw new Error(civicCopy.title);
      return (await response.json()) as CivicMapFigure[];
    },
    [showCivic, tab],
  );
  const civicRead = usePollingRead(readCivic, 30000, true);
  const { result: civic, retry: retryCivic } = civicRead;
  const figures = civic.status === 'ready' ? civic.value : null;
  const citiesById = new Map(world.cities.map((city) => [city.id, city]));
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
  const matchingCities = cities.filter((city) =>
    city.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  const mapView = (
    <section className="league-panel" aria-label={cityCopy.world}>
      <RegionFilter
        regions={world.regions}
        value={region}
        change={setRegion}
        hasClubs={hasClubs}
        changeHasClubs={setHasClubs}
      >
        <SwitchField checked={showTransit} label={railCopy.showTransit} onChange={setShowTransit} />
        <SwitchField checked={showCivic} label={civicCopy.showOnMap} onChange={setShowCivic} />
        {world.regions?.some((item) => item.polygons?.length) && (
          <SwitchField
            checked={showBorders}
            label={cityCopy.showRegionBorders}
            onChange={setShowBorders}
          />
        )}
      </RegionFilter>
      <PollingNotice
        stale={transitRead.stale}
        lastUpdated={transitRead.lastUpdated}
        retry={retryTransit}
      />
      <PollingNotice
        stale={civicRead.stale}
        lastUpdated={civicRead.lastUpdated}
        retry={retryCivic}
      />
      {showTransit && transit.status === 'error' && (
        <button type="button" onClick={retryTransit}>
          {railCopy.retry}
        </button>
      )}
      {showCivic && civic.status === 'error' && (
        <button type="button" onClick={retryCivic}>
          {civicCopy.retryMap}
        </button>
      )}
      <WorldMap
        cities={cities}
        map={world.map}
        zoomable
        overlay={
          <>
            {showBorders && <RegionOverlay regions={world.regions ?? []} bordersOnly />}
            {rail && <TransitOverlay data={rail} />}
          </>
        }
        foreground={showCivic && figures && <CivicMapOverlay figures={figures} cities={cities} />}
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
      >
        {rail && <TransitLegend />}
      </WorldMap>
    </section>
  );
  const cityView = (
    <section className="league-panel">
      <RegionFilter
        regions={world.regions}
        value={region}
        change={setRegion}
        hasClubs={hasClubs}
        changeHasClubs={setHasClubs}
      >
        <label className="ui-select-field">
          {cityCopy.searchCities}
          <input
            className="ui-control"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      </RegionFilter>
      <ul className="world-city-list">
        {matchingCities.map((city) => (
          <li key={city.id}>
            <Link to={`/cities/${encodeURIComponent(city.id)}`}>{city.name}</Link>
            <span>{city.population.toLocaleString('en')}</span>
            <span>{cityCopy.businessCount(world.businessCounts?.[city.id] ?? 0)}</span>
            <span>
              <CityHostBadge tier={city.hostTier} />
            </span>
            <span>{cityCopy.clubCount(clubsByCity.get(city.id)?.length ?? 0)}</span>
          </li>
        ))}
      </ul>
      {!matchingCities.length && <p>{cityCopy.noCityMatches}</p>}
    </section>
  );
  const civicView = (
    <WorldCivicList
      figures={figures}
      cities={citiesById}
      failed={civic.status === 'error'}
      retry={retryCivic}
    />
  );
  return (
    <TabBlock
      label={copy.geography}
      variant="underline"
      selected="map"
      tabs={[
        { id: 'map', label: cityCopy.mapTab, content: mapView },
        { id: 'cities', label: cityCopy.cityList, content: cityView },
        { id: 'civic', label: civicCopy.title, content: civicView },
      ]}
    />
  );
}

function WorldCivicList({
  figures,
  cities,
  failed,
  retry,
}: {
  figures: readonly CivicMapFigure[] | null;
  cities: ReadonlyMap<string, WorldCity>;
  failed: boolean;
  retry: () => void;
}) {
  let content: ReactNode;
  if (failed)
    content = (
      <button type="button" onClick={retry}>
        {civicCopy.retryMap}
      </button>
    );
  else if (!figures) content = <ReadStatus retry={retry} />;
  else if (!figures.length) content = <p>{civicCopy.empty}</p>;
  else
    content = (
      <ul className="city-detail-cards city-civic-list">
        {figures.map((figure) => {
          const city = cities.get(figure.cityId);
          const path = `/civic/${encodeURIComponent(figure.id)}`;
          return (
            <li key={figure.id} className="civic-card">
              <Link to={path} aria-label={figure.name}>
                <CivicPortrait recipe={figure.portrait} gender={figure.gender} />
              </Link>
              <div className="civic-card-details">
                <Link to={path}>{figure.name}</Link>
                {city && <p>{city.name}</p>}
              </div>
            </li>
          );
        })}
      </ul>
    );
  return (
    <section className="league-panel" aria-label={civicCopy.title}>
      {content}
    </section>
  );
}

function WorldEditor({ world, refresh }: { world: WorldData; refresh: () => void }) {
  const [region, setRegion] = useState<RegionId | ''>('');
  const [showRegions, setShowRegions] = useState(false);
  const cities = region ? world.cities.filter((city) => city.region === region) : world.cities;
  const [mapAction, setMapAction] = useState<{
    x: number;
    y: number;
    left: number;
    top: number;
    city?: WorldCity;
  }>();
  const [placementInvalid, setPlacementInvalid] = useState(false);
  const [mapFocus, setMapFocus] = useState<Element | null>(null);
  const changes = useUnsavedEdits();
  const navigate = useNavigate();
  function select(city: WorldCity, anchor: { left: number; top: number }) {
    setMapFocus(document.activeElement);
    setPlacementInvalid(false);
    setMapAction({ x: city.x, y: city.y, ...anchor, city });
  }
  function chooseMapPoint(x: number, y: number, anchor: { left: number; top: number }) {
    setMapFocus(document.activeElement);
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
        <RegionFilter regions={world.regions} value={region} change={setRegion}>
          {world.regions?.some((item) => item.polygons?.length) && (
            <SwitchField
              checked={showRegions}
              label={cityCopy.showRegions}
              onChange={setShowRegions}
            />
          )}
        </RegionFilter>
        <form
          className="map-location-fields"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const x = Number(fields.get('x'));
            const y = Number(fields.get('y'));
            if (!onLand(x, y, world.map?.land)) {
              setPlacementInvalid(true);
              return;
            }
            chooseMapPoint(x, y, { left: (x / mapWidth) * 100, top: (y / mapHeight) * 100 });
          }}
        >
          <label>
            {copy.mapX}
            <input name="x" type="number" min={0} max={mapWidth} step={1} required />
          </label>
          <label>
            {copy.mapY}
            <input name="y" type="number" min={0} max={mapHeight} step={1} required />
          </label>
          <button type="submit">{copy.chooseLocation}</button>
        </form>
        <WorldMap
          cities={cities}
          map={world.map}
          select={select}
          invalid={() => setPlacementInvalid(true)}
          place={chooseMapPoint}
          previewPoint={mapAction}
          overlay={showRegions && <RegionOverlay regions={world.regions ?? []} />}
        >
          {mapAction && (
            <MapCityPopover
              key={`${mapAction.city?.id ?? 'new'}:${mapAction.x},${mapAction.y}`}
              point={mapAction}
              returnFocus={mapFocus}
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
            <ul className="world-city-list world-city-list-manage">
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
      <RegionSettings
        regions={world.regions ?? []}
        map={world.map}
        refresh={() => {
          setRegion('');
          setMapAction(undefined);
          refresh();
        }}
      />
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
  children,
}: {
  regions?: readonly WorldRegion[];
  value: RegionId | '';
  change: (value: RegionId | '') => void;
  hasClubs?: boolean;
  changeHasClubs?: (value: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <FilterBar className="world-map-controls">
      <SelectField
        label={cityCopy.region}
        value={value}
        onChange={(event) => change(event.target.value as RegionId | '')}
      >
        <option value="">{cityCopy.allRegions}</option>
        {(regions ?? regionIds.map((id) => ({ id, name: cityCopy.regions[id] }))).map(
          ({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ),
        )}
      </SelectField>
      {changeHasClubs && (
        <SwitchField
          checked={Boolean(hasClubs)}
          label={cityCopy.hasClubs}
          onChange={changeHasClubs}
        />
      )}
      {children}
    </FilterBar>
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
      agingEnabled: data.get('agingEnabled') === 'on',
      civicMin: Number(data.get('civicMin')),
      civicMax: Number(data.get('civicMax')),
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
      fields={form.fields}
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
      <label className="checkbox-field">
        <input name="agingEnabled" type="checkbox" defaultChecked={world.agingEnabled ?? true} />
        {worldCopy.agingEnabled}
      </label>
      <label>
        {worldCopy.civicMin}
        <FieldError name="civicMin" fields={form.fields}>
          <input
            name="civicMin"
            type="number"
            min={0}
            max={100}
            defaultValue={world.civicMin ?? 12}
            required
          />
        </FieldError>
      </label>
      <label>
        {worldCopy.civicMax}
        <FieldError name="civicMax" fields={form.fields}>
          <input
            name="civicMax"
            type="number"
            min={0}
            max={100}
            defaultValue={world.civicMax ?? 36}
            required
          />
        </FieldError>
      </label>
    </FormPanel>
  );
}
