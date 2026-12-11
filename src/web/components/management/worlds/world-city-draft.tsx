import { useEffect, useRef, useState } from 'react';
import { WorldMap } from '#components/cities/world-map';
import { cityCopy } from '#copy/en/cities';
import { managementCopy } from '#copy/en/management';
import { worldCopy as copy } from '#copy/en/worlds';
import { onLand } from '#helpers/world-map';
import { type CityTier } from '#models/world-enrichment';
import type { WorldDraftCity } from '#models/world';
import type { WorldMapData } from '#models/world-map';
import { QuickCityFields } from './quick-city-fields.tsx';
import { Notify } from '#components/ui/notify';

type Point = { x: number; y: number; left: number; top: number; editing: boolean };

export function WorldCityDraft({
  map,
  cities,
  change,
  drafting,
}: {
  map?: WorldMapData;
  cities: readonly WorldDraftCity[];
  change: (cities: WorldDraftCity[]) => void;
  drafting: (value: boolean) => void;
}) {
  const [point, setPoint] = useState<Point>();
  const [name, setName] = useState('');
  const [tier, setTier] = useState<CityTier>('topLevel');
  const [error, setError] = useState('');
  const popup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    drafting(Boolean(point?.editing));
  }, [drafting, point?.editing]);
  useEffect(() => {
    if (!point || point.editing) return;
    const dismiss = (event: PointerEvent) => {
      if (!popup.current?.contains(event.target as Node)) setPoint(undefined);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPoint(undefined);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', key);
    };
  }, [point]);
  function add() {
    if (!point || !name.trim()) return;
    if (
      cities.some(
        (city) =>
          city.name.toLocaleLowerCase('en') === name.trim().toLocaleLowerCase('en') ||
          (city.x === point.x && city.y === point.y),
      )
    ) {
      setError(copy.duplicateCity);
      return;
    }
    change([...cities, { name: name.trim(), x: point.x, y: point.y, tier }]);
    setPoint(undefined);
    setName('');
    setTier('topLevel');
    setError('');
  }
  const markers = cities.map((city) => ({
    ...city,
    id: `${city.x},${city.y}`,
    hostTier: city.tier,
  }));
  return (
    <>
      <p>{copy.citiesHelp}</p>
      <WorldMap
        cities={markers}
        map={map}
        previewPoint={point}
        outlineLand
        place={(x, y, anchor) => {
          if (!point?.editing) {
            setError('');
            setPoint({ x, y, ...anchor, editing: false });
          }
        }}
        invalid={() => setError(managementCopy.placementInvalid)}
      >
        {point && (
          <div
            ref={popup}
            className="world-map-popover"
            role="group"
            aria-label={copy.addCity}
            style={{
              left: `clamp(0.5rem, calc(${point.left}% - 8rem), calc(100% - 16rem))`,
              top: `min(calc(${point.top}% + 0.5rem), calc(100% - 9rem))`,
            }}
          >
            {point.editing ? (
              <>
                <QuickCityFields
                  name={name}
                  tier={tier}
                  setName={setName}
                  setTier={setTier}
                  add={add}
                />
                <button
                  type="button"
                  onClick={() => {
                    setPoint(undefined);
                    setError('');
                  }}
                >
                  {cityCopy.cancel}
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setPoint({ ...point, editing: true })}>
                {copy.addCity}
              </button>
            )}
          </div>
        )}
      </WorldMap>
      <Notify kind="error" message={error || undefined} />
      {cities.length > 0 && (
        <ul className="world-city-list">
          {cities.map((city) => (
            <li key={`${city.x},${city.y}`}>
              <span>{city.name}</span>
              <span>{cityCopy.classifications[city.tier]}</span>
              <button
                type="button"
                onClick={() => change(cities.filter((other) => other !== city))}
              >
                {copy.removeCity(city.name)}
              </button>
            </li>
          ))}
        </ul>
      )}
      <CoordinatePlacement
        map={map}
        choose={(x, y) => {
          setError('');
          setPoint({ x, y, left: 50, top: 40, editing: true });
        }}
        invalid={() => setError(managementCopy.placementInvalid)}
      />
    </>
  );
}

function CoordinatePlacement({
  map,
  choose,
  invalid,
}: {
  map?: WorldMapData;
  choose: (x: number, y: number) => void;
  invalid: () => void;
}) {
  const [x, setX] = useState('');
  const [y, setY] = useState('');
  return (
    <details>
      <summary>{copy.keyboardPlacement}</summary>
      <label>
        {copy.coordinateX}
        <input
          className="ui-control"
          type="number"
          min="0"
          max="960"
          step="1"
          value={x}
          onChange={(event) => setX(event.target.value)}
        />
      </label>
      <label>
        {copy.coordinateY}
        <input
          className="ui-control"
          type="number"
          min="0"
          max="480"
          step="1"
          value={y}
          onChange={(event) => setY(event.target.value)}
        />
      </label>
      <button
        type="button"
        onClick={() => {
          const nx = Number(x),
            ny = Number(y);
          if (
            x &&
            y &&
            Number.isSafeInteger(nx) &&
            Number.isSafeInteger(ny) &&
            onLand(nx, ny, map?.land)
          )
            choose(nx, ny);
          else invalid();
        }}
      >
        {copy.addCity}
      </button>
    </details>
  );
}
