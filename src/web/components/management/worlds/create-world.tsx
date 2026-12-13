import { EditorSection } from '#components/management/editors/editor-section';
import { EditorScreen, useEditorNavigation } from '#components/management/editors/editor-dialog';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { FormPanel, SaveStatus } from '#components/management/forms';
import { useManagementWrite } from '#hooks/use-management';
import { useEditorSession } from '#components/management/session';
import { managementRequest } from '#api/management';
import { ManagementRequestError } from '#errors/custom-errors';
import { worldCopy as copy } from '#copy/en/worlds';
import type { WorldMapData, WorldMapErrorPreview } from '#models/world-map';
import type { WorldDraftCity } from '#models/world';
import { WorldCityDraft } from './world-city-draft.tsx';
import { managementCopy } from '#copy/en/management';

type Draft = { name: FormDataEntryValue | null; seed: number; svg?: string };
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
  const { session } = useEditorSession();
  const validation = useRef<AbortController | undefined>(undefined);
  const [selection, setSelection] = useState<{
    svg?: string;
    map?: WorldMapData;
    pending?: boolean;
    error?: string;
    diagnostic?: WorldMapErrorPreview;
  }>();
  const [preview, setPreview] = useState<{ draft: Draft; map?: WorldMapData }>();
  const [cities, setCities] = useState<WorldDraftCity[]>([]);
  const [generateCities, setGenerateCities] = useState(true);
  const [drafting, setDrafting] = useState(false);
  useEffect(() => () => validation.current?.abort(), []);
  async function selectMap(file: File | undefined) {
    validation.current?.abort();
    setCities([]);
    if (!file) {
      setSelection(undefined);
      return;
    }
    if (file.size > 256_000) {
      setSelection({ error: copy.mapTooLarge });
      return;
    }
    const controller = new AbortController();
    validation.current = controller;
    setSelection({ pending: true });
    try {
      const svg = await file.text();
      if (controller.signal.aborted) return;
      const map = await managementRequest<WorldMapData>('/api/installation/world-map/preview', {
        method: 'POST',
        body: { svg },
        csrf: session?.csrf,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) setSelection({ svg, map });
    } catch (error) {
      if (!controller.signal.aborted) {
        const diagnostic =
          error instanceof ManagementRequestError
            ? (error.details as { preview?: WorldMapErrorPreview } | null)?.preview
            : undefined;
        setSelection({ error: (error as Error).message, diagnostic });
      }
    }
  }
  async function submit(fields: FormData) {
    const file = fields.get('map');
    const base = { name: fields.get('name'), seed: Number(fields.get('seed')) };
    if (file instanceof File && file.name && (!selection?.map || !selection.svg)) return;
    setPreview({
      draft: { ...base, ...(selection?.svg && { svg: selection.svg }) },
      map: selection?.map,
    });
    editor?.open({ id: 'world-map-verification', title: copy.mapPreview });
  }
  async function confirm() {
    if (!preview) return;
    const result = await create.write<{ id: string }>('/api/installation/worlds', 'POST', {
      ...preview.draft,
      cities,
      generateCities,
    });
    if (result.ok) {
      setPreview(undefined);
      refresh();
      flushSync(() => editor?.finish());
      window.location.assign(`/worlds/${result.result.id}/manage/world`);
    }
  }
  return (
    <>
      <FormPanel
        title={copy.create}
        action={copy.create}
        pending={create.pending || Boolean(selection?.pending)}
        submitDisabled={Boolean(selection && !selection.map)}
        status={
          <>
            <SaveStatus {...create} />
            <SaveStatus pending={selection?.pending} error={selection?.error} />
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
          <input
            name="map"
            type="file"
            accept=".svg,image/svg+xml"
            onChange={(event) => void selectMap(event.currentTarget.files?.[0])}
          />
        </label>
        {selection?.map || selection?.diagnostic ? (
          <MapPreview
            map={selection?.map}
            diagnostic={selection?.diagnostic}
            label={copy.mapInlinePreview}
          />
        ) : (
          <div className="management-subtext management-wide">
            <strong>{managementCopy.svgContract}</strong>
            <p>{managementCopy.svgHelp}</p>
          </div>
        )}
      </FormPanel>
      {preview && (
        <EditorScreen id="world-map-verification">
          <MapConfirmation
            map={preview.map}
            cities={cities}
            change={setCities}
            generateCities={generateCities}
            setGenerateCities={setGenerateCities}
            drafting={drafting}
            setDrafting={setDrafting}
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
  cities,
  change,
  generateCities,
  setGenerateCities,
  drafting,
  setDrafting,
  pending,
  error,
  confirm,
}: {
  map?: WorldMapData;
  cities: readonly WorldDraftCity[];
  change: (cities: WorldDraftCity[]) => void;
  generateCities: boolean;
  setGenerateCities: (value: boolean) => void;
  drafting: boolean;
  setDrafting: (value: boolean) => void;
  pending: boolean;
  error: string;
  confirm: () => void;
}) {
  return (
    <FormPanel
      action={copy.confirmMap}
      pending={pending}
      submitDisabled={drafting}
      submit={confirm}
      status={<SaveStatus pending={pending} error={error} />}
    >
      <label>
        <input
          type="checkbox"
          checked={generateCities}
          onChange={(event) => setGenerateCities(event.target.checked)}
        />
        {copy.generateCities}
      </label>
      <div className="management-wide">
        <WorldCityDraft map={map} cities={cities} change={change} drafting={setDrafting} />
      </div>
    </FormPanel>
  );
}

function MapPreview({
  map,
  diagnostic,
  label,
}: {
  map?: WorldMapData;
  diagnostic?: WorldMapErrorPreview;
  label: string;
}) {
  return (
    <svg className="world-map management-wide" viewBox="0 0 960 480" role="img" aria-label={label}>
      <g dangerouslySetInnerHTML={{ __html: map?.svg ?? diagnostic?.svg ?? '' }} />
      {map?.land.map((polygon, index) => (
        <polygon
          key={index}
          points={polygon.map(([x, y]) => `${x},${y}`).join(' ')}
          fill="none"
          stroke="var(--destructive, currentColor)"
          strokeWidth="4"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {diagnostic?.location && (
        <rect
          {...diagnostic.location}
          fill="none"
          stroke="var(--destructive, #b00020)"
          strokeWidth="3"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}
