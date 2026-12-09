import { useState, type MouseEvent } from 'react';
import { Link } from 'react-router';
import {
  EditPrompt,
  FormPanel,
  ManagementPage,
  ReadStatus,
  SaveStatus,
} from '#components/management/forms';
import { managementCopy as copy } from '#copy/en/management';
import { land, mapHeight, mapWidth, onLand } from '#helpers/world-map';
import { useManagementRead, useManagementWrite, useUnsavedEdits } from '#hooks/use-management';
import type { NamePool, PoolKind, WorldCity, WorldSettings } from '#models/management';

type WorldData = WorldSettings & {
  cities: WorldCity[];
  clubs: { id: string; name: string; cityId: string; leagueId: string; color: string }[];
};

export function WorldPage({ editing = false }: { editing?: boolean }) {
  const read = useManagementRead<WorldData>(editing ? '/api/manage/world' : '/api/world');
  return (
    <ManagementPage
      title={editing ? copy.editWorld : (read.data?.name ?? copy.world)}
      showLinks={editing}
      trail={editing ? [{ href: '/manage', label: copy.manage }] : undefined}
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

function WorldMap({
  cities,
  selected,
  select,
  place,
  invalid,
}: {
  cities: readonly WorldCity[];
  selected?: string;
  select: (city: WorldCity) => void;
  place?: (x: number, y: number) => void;
  invalid?: () => void;
}) {
  function mapClick(event: MouseEvent<SVGSVGElement>) {
    const svg = event.currentTarget;
    const transform = svg.getScreenCTM()?.inverse();
    if (!transform || !place) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform);
    const x = Math.round(point.x);
    const y = Math.round(point.y);
    if (onLand(x, y)) place(x, y);
    else invalid?.();
  }
  return (
    <svg
      viewBox={`0 0 ${mapWidth} ${mapHeight}`}
      className="world-map"
      data-placement={Boolean(place)}
      role="img"
      aria-label={copy.geography}
      onClick={mapClick}
    >
      {land.map((polygon, index) => (
        <polygon
          key={index}
          points={polygon.map(([x, y]) => `${x},${y}`).join(' ')}
          className="world-map-land"
        />
      ))}
      {cities.map((city) => (
        <g
          key={city.id}
          onClick={(event) => {
            event.stopPropagation();
            select(city);
          }}
        >
          <circle
            className="world-map-city"
            cx={city.x}
            cy={city.y}
            r={6}
            data-selected={selected === city.id}
          >
            <title>{city.name}</title>
          </circle>
          <text className="world-map-label" x={city.x + 10} y={city.y - 4}>
            {city.name}
          </text>
        </g>
      ))}
    </svg>
  );
}

function WorldView({ world }: { world: WorldData }) {
  const [selected, setSelected] = useState('');
  const cities = selected ? world.cities.filter(({ id }) => id === selected) : world.cities;
  return (
    <section className="league-panel">
      <h2>{copy.geography}</h2>
      <WorldMap cities={world.cities} selected={selected} select={({ id }) => setSelected(id)} />
      <label>
        {copy.city}{' '}
        <select value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">{copy.world}</option>
          {world.cities.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="world-cities">
        {cities.map(({ id, name, timeZone }) => {
          const clubs = world.clubs.filter(({ cityId }) => cityId === id);
          return (
            <article key={id}>
              <h3>{name}</h3>
              <p className="management-subtext">{timeZone}</p>
              {clubs.length ? (
                <ul>
                  {clubs.map((club) => (
                    <li key={club.id}>
                      <Link to={`/leagues/${club.leagueId}/teams/${club.id}`}>{club.name}</Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{copy.noClubs}</p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function WorldEditor({ world, refresh }: { world: WorldData; refresh: () => void }) {
  const [selected, setSelected] = useState('');
  const [point, setPoint] = useState<{ x: number; y: number }>();
  const [placement, setPlacement] = useState<'off' | 'ready' | 'invalid'>('off');
  const changes = useUnsavedEdits();
  const city = world.cities.find(({ id }) => id === selected);
  function select(id: string) {
    if (id === selected || (changes.dirty.city && !window.confirm(copy.discard))) return;
    changes.mark('city', false);
    setSelected(id);
    setPoint(undefined);
    setPlacement('off');
  }
  return (
    <>
      <EditPrompt blocker={changes.blocker} />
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
        <p className="management-subtext">{copy.placement}</p>
        <WorldMap
          cities={world.cities}
          selected={selected}
          select={({ id }) => select(id)}
          invalid={() => setPlacement('invalid')}
          place={
            placement === 'off'
              ? undefined
              : (x, y) => {
                  setPoint({ x, y });
                  changes.mark('city', true);
                  setPlacement('off');
                }
          }
        />
        <div className="management-fields management-inline">
          <label>
            {copy.city}{' '}
            <select value={selected} onChange={(event) => select(event.target.value)}>
              <option value="">{copy.addCity}</option>
              {world.cities.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            aria-pressed={placement !== 'off'}
            onClick={() => setPlacement(placement === 'off' ? 'ready' : 'off')}
          >
            {placement === 'off' ? copy.choosePlacement : copy.cancelPlacement}
          </button>
        </div>
        {placement !== 'off' && (
          <p role="status" className="management-subtext">
            {placement === 'invalid' ? copy.placementInvalid : copy.placementReady}
          </p>
        )}
      </section>
      <CityForm
        key={`${selected}:${city?.revision ?? 0}`}
        city={city}
        timeZone={world.timeZone}
        point={point}
        changed={(dirty) => changes.mark('city', dirty)}
        saved={(id) => {
          changes.mark('city', false);
          setSelected(id);
          setPoint(undefined);
          setPlacement('off');
          refresh();
        }}
      />
    </>
  );
}

function CityForm({
  city,
  timeZone,
  point,
  changed,
  saved,
}: {
  city?: WorldCity;
  timeZone: string;
  point?: { x: number; y: number };
  changed: (dirty: boolean) => void;
  saved: (id: string) => void;
}) {
  const form = useManagementWrite();
  const [manual, setManual] = useState(
    city ? { x: String(city.x), y: String(city.y) } : { x: '', y: '' },
  );
  const [usedPoint, setUsedPoint] = useState(point);
  if (point !== usedPoint) {
    setUsedPoint(point);
    if (point) setManual({ x: String(point.x), y: String(point.y) });
  }
  const path = '/api/manage/world/cities';
  async function submit(data: FormData) {
    const input = Object.fromEntries(data);
    const result = await form.write<WorldCity>(
      city ? `${path}/${city.id}` : path,
      city ? 'PUT' : 'POST',
      {
        ...input,
        x: Number(input.x),
        y: Number(input.y),
        revision: city?.revision,
      },
    );
    if (result.ok) saved(result.result.id);
  }
  async function remove() {
    if (!city || !window.confirm(copy.confirmRemove)) return;
    const result = await form.write(`${path}/${city.id}`, 'DELETE', { revision: city.revision });
    if (result.ok) saved('');
  }
  return (
    <FormPanel
      title={city?.name ?? copy.addCity}
      change={() => changed(true)}
      submit={(data) => void submit(data)}
      pending={form.pending}
      status={<SaveStatus {...form} />}
    >
      <label>
        {copy.name}
        <input name="name" defaultValue={city?.name} required />
      </label>
      <label>
        {copy.timeZone}
        <input name="timeZone" defaultValue={city?.timeZone ?? timeZone} required />
      </label>
      <label>
        {copy.cityX}
        <input
          name="x"
          type="number"
          step="any"
          value={manual.x}
          onChange={(event) => setManual({ ...manual, x: event.target.value })}
          required
        />
      </label>
      <label>
        {copy.cityY}
        <input
          name="y"
          type="number"
          step="any"
          value={manual.y}
          onChange={(event) => setManual({ ...manual, y: event.target.value })}
          required
        />
      </label>
      {city && (
        <button type="button" onClick={() => void remove()}>
          {copy.deleteCity}
        </button>
      )}
    </FormPanel>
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
  const [pools, setPools] = useState(
    world.pools.map((pool, index) => ({ ...pool, id: index, text: pool.names.join('\n') })),
  );
  const [next, setNext] = useState(pools.length);
  const [preview, setPreview] =
    useState<{ city: string; league: string; firstName: string; lastName: string }[]>();
  function add() {
    setPools([...pools, { id: next, kind: 'city', locale: '*', weight: 0.5, names: [], text: '' }]);
    setNext(next + 1);
    changed(true);
  }
  async function submit(data: FormData) {
    const result = await form.write('/api/manage/world', 'PUT', {
      ...Object.fromEntries(data),
      revision: world.revision,
      pools: pools.map(({ kind, locale, weight, text }) => ({
        kind,
        locale,
        weight,
        names: text
          .split('\n')
          .map((name) => name.trim())
          .filter(Boolean),
      })),
    });
    if (result.ok) {
      changed(false);
      refresh();
    }
  }
  async function samples() {
    const result = await form.write<typeof preview>('/api/manage/world/names', 'POST', {
      pools: pools.map(({ kind, locale, weight, text }) => ({
        kind,
        locale,
        weight,
        names: text
          .split('\n')
          .map((name) => name.trim())
          .filter(Boolean),
      })),
      locale: pools.find(({ locale }) => locale !== '*')?.locale ?? 'en-US',
    });
    if (result.ok) setPreview(result.result);
  }
  return (
    <FormPanel
      title={copy.world}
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
        {copy.defaultZone}
        <input name="timeZone" defaultValue={world.timeZone} required />
      </label>
      <fieldset>
        <legend>{copy.pools}</legend>
        {pools.map((pool) => (
          <PoolFields
            key={pool.id}
            pool={pool}
            text={pool.text}
            edit={(patch) =>
              setPools(
                pools.map((entry) => (entry.id === pool.id ? { ...entry, ...patch } : entry)),
              )
            }
            remove={() => {
              setPools(pools.filter((entry) => entry.id !== pool.id));
              changed(true);
            }}
          />
        ))}
        <button type="button" onClick={add}>
          {copy.addPool}
        </button>{' '}
        <button type="button" onClick={() => void samples()}>
          {copy.previewNames}
        </button>
        {preview && (
          <ul>
            {preview.map(({ city, league, firstName, lastName }, index) => (
              <li key={index}>
                {city} · {league} · {firstName} {lastName}
              </li>
            ))}
          </ul>
        )}
      </fieldset>
    </FormPanel>
  );
}

function PoolFields({
  pool,
  text,
  edit,
  remove,
}: {
  pool: NamePool;
  text: string;
  edit: (patch: Partial<NamePool> & { text?: string }) => void;
  remove: () => void;
}) {
  return (
    <fieldset className="management-fields">
      <label>
        {copy.poolKind}
        <select
          value={pool.kind}
          onChange={(event) => edit({ kind: event.target.value as PoolKind })}
        >
          {Object.entries(copy.poolLabels).map(([kind, name]) => (
            <option key={kind} value={kind}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        {copy.locale}
        <input
          value={pool.locale}
          onChange={(event) => edit({ locale: event.target.value })}
          required
        />
      </label>
      <label>
        {copy.chance}
        <input
          type="number"
          min="0"
          max="1"
          step="0.01"
          value={pool.weight}
          onChange={(event) => edit({ weight: Number(event.target.value) })}
          required
        />
      </label>
      <label className="management-wide">
        {copy.poolNames}
        <textarea value={text} onChange={(event) => edit({ text: event.target.value })} required />
      </label>
      <button type="button" onClick={remove}>
        {copy.removePool}
      </button>
    </fieldset>
  );
}
