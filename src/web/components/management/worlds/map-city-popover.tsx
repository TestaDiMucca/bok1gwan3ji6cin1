import { useEffect, useRef, useState } from 'react';
import { SelectField } from '#components/ui/controls';
import { SaveStatus } from '#components/management/forms';
import { useManagementWrite } from '#hooks/use-management';
import { cityCopy } from '#copy/en/cities';
import { managementCopy as copy } from '#copy/en/management';
import { worldCopy } from '#copy/en/worlds';
import type { CityTier } from '#models/world-enrichment';
import type { WorldCity } from '#models/management';
import { QuickCityFields } from './quick-city-fields.tsx';

type Point = { x: number; y: number; left: number; top: number };
export function MapCityPopover({
  point,
  cities,
  city,
  close,
  fullSetup,
  move,
  created,
}: {
  point: Point;
  cities: readonly WorldCity[];
  city?: WorldCity;
  close: () => void;
  fullSetup: () => void;
  move: (id: string) => void;
  created: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(Boolean(city));
  const [moving, setMoving] = useState(false);
  const [name, setName] = useState(city?.name ?? '');
  const [tier, setTier] = useState<CityTier>(city?.tier ?? 'topLevel');
  const form = useManagementWrite();
  useEffect(() => {
    if (editing || moving) return;
    const dismiss = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', key);
    };
  }, [editing, moving, close]);
  async function add() {
    if (!name.trim() || form.pending) return;
    const path = city
      ? `/api/manage/world/cities/${encodeURIComponent(city.id)}`
      : '/api/manage/world/cities';
    const result = await form.write(path, city ? 'PUT' : 'POST', {
      name: name.trim(),
      tier,
      x: point.x,
      y: point.y,
      revision: city?.revision,
    });
    if (result.ok) created();
  }
  return (
    <div
      ref={ref}
      className="world-map-popover"
      role="group"
      aria-label={copy.mapActions}
      style={{
        left: `clamp(0.5rem, calc(${point.left}% - 8rem), calc(100% - 16rem))`,
        top: `min(calc(${point.top}% + 0.5rem), calc(100% - 9rem))`,
      }}
    >
      {editing ? (
        <QuickCityFields
          name={name}
          tier={tier}
          setName={setName}
          setTier={setTier}
          add={() => void add()}
          pending={form.pending}
          action={city ? copy.save : undefined}
        />
      ) : (
        <button type="button" onClick={() => setEditing(true)}>
          {copy.newCity}
        </button>
      )}
      <button type="button" disabled={form.pending} onClick={fullSetup}>
        {worldCopy.fullCitySetup}
      </button>
      {!editing &&
        (moving ? (
          <SelectField
            label={copy.moveCityHere}
            value=""
            onChange={(event) => move(event.target.value)}
          >
            <option value="">{copy.city}</option>
            {cities.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </SelectField>
        ) : (
          <button type="button" onClick={() => setMoving(true)}>
            {copy.moveCityHere}
          </button>
        ))}
      <button type="button" disabled={form.pending} onClick={close}>
        {cityCopy.cancel}
      </button>
      <SaveStatus {...form} />
    </div>
  );
}
