import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { CityForm } from '#components/cities/city-form';
import { EditPrompt, ManagementPage, ReadStatus } from '#components/management/forms';
import { useManagementRead, useUnsavedEdits } from '#hooks/use-management';
import { managementCopy as copy } from '#copy/en/management';
import { onLand, pointOnLand } from '#helpers/world-map';
import { randomFor } from '#helpers/generation/selection';
import type { WorldMapData } from '#models/world-map';
import type { WorldCity } from '#models/management';
import type { WorldRegion } from '#models/world-enrichment';
import '#styles/cities.css';

function queryPoint(query: URLSearchParams, map?: WorldMapData | null) {
  if (!query.has('x') || !query.has('y')) return undefined;
  const x = Number(query.get('x')),
    y = Number(query.get('y'));
  return onLand(x, y, map?.land) ? { x, y } : undefined;
}
export function ManageCityPage() {
  const { id = 'new' } = useParams();
  const [query] = useSearchParams();
  const read = useManagementRead<{ city?: WorldCity }>(
    id === 'new' ? '/api/manage/world' : `/api/manage/world/cities/${encodeURIComponent(id)}`,
  );
  const mapRead = useManagementRead<{ map?: WorldMapData | null; regions: WorldRegion[] }>(
    '/api/manage/world',
  );
  return (
    <ManagementPage
      title={read.data?.city?.name ?? copy.addCity}
      trail={[{ href: '/manage/world', label: copy.world }]}
    >
      {read.data && mapRead.data ? (
        <CityEditor
          key={`${id}:${read.data.city?.revision ?? 0}`}
          city={read.data.city}
          initialPoint={queryPoint(query, mapRead.data.map)}
          map={mapRead.data.map}
          regions={mapRead.data.regions}
          refresh={read.refresh}
        />
      ) : (
        <ReadStatus
          error={read.error ?? mapRead.error}
          retry={() => {
            read.refresh();
            mapRead.refresh();
          }}
        />
      )}
    </ManagementPage>
  );
}
function CityEditor({
  city,
  map,
  regions,
  initialPoint,
  refresh,
}: {
  city?: WorldCity;
  map?: WorldMapData | null;
  regions: WorldRegion[];
  initialPoint?: { x: number; y: number };
  refresh: () => void;
}) {
  const navigate = useNavigate();
  const [point] = useState(
    initialPoint ?? city ?? pointOnLand(randomFor(87121, 'new-city'), map?.land),
  );
  const changes = useUnsavedEdits();
  const initialized = useRef(false);
  const [savedId, setSavedId] = useState<string>();
  const handledSave = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (savedId === undefined || handledSave.current === savedId) return;
    handledSave.current = savedId;
    if (!savedId) void navigate('/manage/world');
    else {
      void navigate(`/manage/world/cities/${encodeURIComponent(savedId)}`, { replace: true });
      if (city) refresh();
    }
  }, [savedId, city, navigate, refresh]);
  useEffect(() => {
    if (
      !initialized.current &&
      initialPoint &&
      (!city || city.x !== initialPoint.x || city.y !== initialPoint.y)
    ) {
      initialized.current = true;
      changes.mark('city', true);
    }
  });
  return (
    <>
      <EditPrompt blocker={changes.blocker} />
      <CityForm
        city={city}
        point={point}
        regions={regions}
        changed={(dirty) => changes.mark('city', dirty)}
        saved={(id) => {
          changes.mark('city', false);
          setSavedId(id);
        }}
      />
    </>
  );
}
