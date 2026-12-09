import { WorldPlaybackSettings } from '#components/management/worlds/playback-settings';
import { InstallationPanel } from '#components/management/worlds/world-admin';
import { worldCopy } from '#copy/en/worlds';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { WorldMap } from '#components/cities/world-map';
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

type WorldData = WorldSettings & {
  cities: WorldCity[];
  clubs: { id: string; name: string; cityId: string; leagueId: string; color: string }[];
};

export function WorldPage({ editing = false }: { editing?: boolean }) {
  const read = useManagementRead<WorldData>(editing ? '/api/manage/world' : '/api/world');
  return (
    <ManagementPage
      title={editing ? copy.world : (read.data?.name ?? copy.geography)}
      breadcrumbCurrent={editing ? copy.world : copy.geography}
      showLinks={editing}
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
  const [selected, setSelected] = useState('');
  const navigate = useNavigate();
  const cities = selected ? world.cities.filter(({ id }) => id === selected) : world.cities;
  return (
    <section className="league-panel" aria-label={copy.geography}>
      <WorldMap
        cities={world.cities}
        map={world.map}
        selected={selected}
        select={({ id }) => void navigate(`/cities/${encodeURIComponent(id)}`)}
      />
      <SelectField
        label={copy.city}
        value={selected}
        onChange={(event) => setSelected(event.target.value)}
      >
        <option value="">{copy.world}</option>
        {world.cities.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </SelectField>
      <ul className="world-city-list">
        {cities.map((city) => (
          <li key={city.id}>
            <Link to={`/cities/${encodeURIComponent(city.id)}`}>{city.name}</Link>
            <span>{city.population.toLocaleString('en')}</span>
            <span>{cityCopy.tiers[city.hostTier]}</span>
            <span>
              {cityCopy.clubCount(world.clubs.filter(({ cityId }) => cityId === city.id).length)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function WorldEditor({ world, refresh }: { world: WorldData; refresh: () => void }) {
  const [mapAction, setMapAction] = useState<{
    x: number;
    y: number;
    left: number;
    top: number;
    moving: boolean;
  }>();
  const [placementInvalid, setPlacementInvalid] = useState(false);
  const changes = useUnsavedEdits();
  const navigate = useNavigate();
  function select(id: string) {
    void navigate(`/manage/world/cities/${encodeURIComponent(id)}`);
  }
  function chooseMapPoint(x: number, y: number, anchor: { left: number; top: number }) {
    setPlacementInvalid(false);
    setMapAction({ x, y, ...anchor, moving: false });
  }
  function startNewCity() {
    if (mapAction) void navigate(`/manage/world/cities/new?x=${mapAction.x}&y=${mapAction.y}`);
  }
  function moveCity(id: string) {
    if (id && mapAction)
      void navigate(
        `/manage/world/cities/${encodeURIComponent(id)}?x=${mapAction.x}&y=${mapAction.y}`,
      );
  }
  return (
    <>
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
        <details>
          <summary>{copy.svgContract}</summary>
          <p className="management-subtext">{copy.svgHelp}</p>
        </details>
        <WorldMap
          cities={world.cities}
          map={world.map}
          select={({ id }) => select(id)}
          invalid={() => setPlacementInvalid(true)}
          place={chooseMapPoint}
        >
          {mapAction && (
            <div
              className="world-map-popover"
              style={{
                left: `clamp(0.5rem, calc(${mapAction.left}% - 8rem), calc(100% - 16rem))`,
                top: `min(calc(${mapAction.top}% + 0.5rem), calc(100% - 9rem))`,
              }}
              role="group"
              aria-label={copy.mapActions}
            >
              <button type="button" onClick={startNewCity}>
                {copy.newCity}
              </button>
              {mapAction.moving ? (
                <SelectField
                  label={copy.moveCityHere}
                  value=""
                  onChange={(event) => moveCity(event.target.value)}
                >
                  <option value="">{copy.city}</option>
                  {world.cities.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </SelectField>
              ) : (
                <button type="button" onClick={() => setMapAction({ ...mapAction, moving: true })}>
                  {copy.moveCityHere}
                </button>
              )}
              <button type="button" onClick={() => setMapAction(undefined)}>
                {cityCopy.cancel}
              </button>
            </div>
          )}
        </WorldMap>
        <ul className="world-city-list">
          {world.cities.map((city) => (
            <li key={city.id}>
              <Link to={`/manage/world/cities/${encodeURIComponent(city.id)}`}>{city.name}</Link>
              <span>{city.population.toLocaleString('en')}</span>
              <span>{cityCopy.tiers[city.hostTier]}</span>
              <span>
                {cityCopy.clubCount(world.clubs.filter(({ cityId }) => cityId === city.id).length)}
              </span>
            </li>
          ))}
        </ul>
        {placementInvalid && (
          <p role="status" className="management-subtext">
            {copy.placementInvalid}
          </p>
        )}
      </section>
      <WorldPlaybackSettings mark={changes.mark} dirty={changes.dirty} />
      <p>
        <Link to="/manage/world/settings">{worldCopy.maintenance}</Link>
      </p>
    </>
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
  }
  return (
    <FormPanel
      title={cityCopy.worldSettings}
      submit={(data) => void submit(data)}
      change={() => changed(true)}
      pending={form.pending}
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
