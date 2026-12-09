import { EditorSection } from '#components/management/editors/editor-section';
import { EditorScreen, useEditorNavigation } from '#components/management/editors/editor-dialog';
import { useState } from 'react';
import { FormPanel, SaveStatus } from '#components/management/forms';
import { useManagementWrite } from '#hooks/use-management';
import { worldCopy as copy } from '#copy/en/worlds';
import type { WorldMapData } from '#models/world-map';

type Draft = { name: FormDataEntryValue | null; seed: number; svg: string };
export function CreateWorld({ refresh }: { refresh: () => void }) {
  return (
    <EditorSection title={copy.create} action={copy.create}>
      <CreateWorldForm refresh={refresh} />
    </EditorSection>
  );
}
function CreateWorldForm({ refresh }: { refresh: () => void }) {
  const editor = useEditorNavigation();
  const create = useManagementWrite();
  const validate = useManagementWrite();
  const [preview, setPreview] = useState<{ draft: Draft; map: WorldMapData }>();
  const [error, setError] = useState('');
  async function submit(fields: FormData) {
    setError('');
    const file = fields.get('map');
    const base = { name: fields.get('name'), seed: Number(fields.get('seed')) };
    if (!(file instanceof File) || !file.name) {
      const result = await create.write<{ id: string }>('/api/installation/worlds', 'POST', base);
      if (result.ok) {
        refresh();
        editor?.finish();
        window.location.assign(`/worlds/${result.result.id}/manage/world`);
      }
      return;
    }
    if (file.size > 256_000) {
      setError(copy.mapTooLarge);
      return;
    }
    const svg = await file.text();
    const result = await validate.write<WorldMapData>(
      '/api/installation/world-map/preview',
      'POST',
      { svg },
    );
    if (result.ok) {
      setPreview({ draft: { ...base, svg }, map: result.result });
      editor?.open({ id: 'world-map-verification', title: copy.mapPreview });
    }
  }
  async function confirm() {
    if (!preview) return;
    const result = await create.write<{ id: string }>(
      '/api/installation/worlds',
      'POST',
      preview.draft,
    );
    if (result.ok) {
      setPreview(undefined);
      refresh();
      editor?.finish();
      window.location.assign(`/worlds/${result.result.id}/manage/world`);
    }
  }
  return (
    <>
      <FormPanel
        title={copy.create}
        action={copy.create}
        pending={create.pending || validate.pending}
        status={
          <>
            <SaveStatus {...create} />
            <SaveStatus pending={validate.pending} error={validate.error} />
            {error && <p role="alert">{error}</p>}
          </>
        }
        submit={(fields) => void submit(fields)}
      >
        <label>
          {copy.name}
          <input name="name" required maxLength={120} />
        </label>
        <label>
          {copy.seed}
          <input
            name="seed"
            type="number"
            min={0}
            max={4294967295}
            step={1}
            defaultValue={0}
            required
          />
        </label>
        <label>
          {copy.mapUpload}
          <input name="map" type="file" accept=".svg,image/svg+xml" />
        </label>
      </FormPanel>
      {preview && (
        <EditorScreen id="world-map-verification">
          <MapConfirmation
            map={preview.map}
            pending={create.pending}
            error={create.error}
            confirm={() => void confirm()}
          />
        </EditorScreen>
      )}
    </>
  );
}

function MapConfirmation({
  map,
  pending,
  error,
  confirm,
}: {
  map: WorldMapData;
  pending: boolean;
  error: string;
  confirm: () => void;
}) {
  return (
    <FormPanel
      action={copy.confirmMap}
      pending={pending}
      submit={confirm}
      status={<SaveStatus pending={pending} error={error} />}
    >
      <svg
        className="world-map management-wide"
        viewBox="0 0 960 480"
        role="img"
        aria-label={copy.mapPreview}
      >
        <g dangerouslySetInnerHTML={{ __html: map.svg }} />
        {map.land.map((polygon, index) => (
          <polygon
            key={index}
            points={polygon.map(([x, y]) => `${x},${y}`).join(' ')}
            fill="none"
            stroke="var(--destructive, currentColor)"
            strokeWidth="4"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
    </FormPanel>
  );
}
