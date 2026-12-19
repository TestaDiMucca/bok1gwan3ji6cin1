import { EditorDialog, useEditorNavigation } from '#components/management/editors/editor-dialog';
import { FormPanel, SaveStatus } from '#components/management/forms';
import { cityCopy as copy } from '#copy/en/cities';
import { useManagementWrite } from '#hooks/use-management';
import type { WorldRegion } from '#models/world-enrichment';
import { useRef, useState } from 'react';
import { DemographicSliders } from '#components/cities/demographics/demographic-sliders';
import type { WorldMapData } from '#models/world-map';
import { RegionPreview } from './region-preview.tsx';
import { Pencil } from 'lucide-react';
import { IconButton } from '#components/ui/icon-button';
import { SelectField } from '#components/ui/controls';

export function RegionSettings({
  regions,
  map,
  refresh,
}: {
  regions: readonly WorldRegion[];
  map?: WorldMapData | null;
  refresh: () => void;
}) {
  const reprocess = useManagementWrite();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  async function regenerate() {
    if (!window.confirm(copy.confirmReprocessRegions)) return;
    const result = await reprocess.write('/api/manage/world/regions/reprocess', 'POST', {});
    if (result.ok) refresh();
  }
  return (
    <section className="league-panel management-panel">
      <div className="editor-summary-heading">
        <h2>{copy.regionSettings}</h2>
        <IconButton
          ref={trigger}
          label={copy.editRegions}
          icon={<Pencil size={16} aria-hidden="true" />}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        />
      </div>
      <ul className="management-list">
        {regions.map((region) => (
          <li key={region.id}>
            <strong>{region.name}</strong>
          </li>
        ))}
      </ul>
      {open && (
        <EditorDialog
          title={copy.regionSettings}
          restoreFocus={trigger}
          close={() => setOpen(false)}
        >
          <RegionEditor regions={regions} map={map} refresh={refresh} />
        </EditorDialog>
      )}
      <div className="form-actions">
        <button type="button" disabled={reprocess.pending} onClick={() => void regenerate()}>
          {copy.reprocessRegions}
        </button>
      </div>
      <SaveStatus {...reprocess} />
    </section>
  );
}

function RegionEditor({
  regions,
  map,
  refresh,
}: {
  regions: readonly WorldRegion[];
  map?: WorldMapData | null;
  refresh: () => void;
}) {
  const editor = useEditorNavigation();
  const [selected, setSelected] = useState(regions[0]?.id);
  const region = regions.find((item) => item.id === selected);
  function select(id: WorldRegion['id']) {
    if (id === selected) return;
    if (editor?.dirty && !window.confirm(copy.discardRegionEdits)) return;
    editor?.mark(false);
    setSelected(id);
  }
  return (
    <div className="region-editor">
      <RegionPreview regions={regions} map={map} selected={selected} select={select} />
      {region && (
        <section aria-label={region.name}>
          <h3>{region.name}</h3>
          <RegionForm key={`${region.id}:${region.revision}`} region={region} refresh={refresh} />
          <RegionMerge
            key={region.id}
            region={region}
            regions={regions}
            combined={(id) => {
              editor?.mark(false);
              setSelected(id);
              refresh();
            }}
          />
        </section>
      )}
    </div>
  );
}

function RegionMerge({
  region,
  regions,
  combined,
}: {
  region: WorldRegion;
  regions: readonly WorldRegion[];
  combined: (id: WorldRegion['id']) => void;
}) {
  const editor = useEditorNavigation();
  const form = useManagementWrite();
  const others = regions.filter((item) => item.id !== region.id);
  const [destination, setDestination] = useState<WorldRegion['id'] | ''>('');
  const target = others.find((item) => item.id === destination);
  async function merge() {
    if (!target || !window.confirm(copy.confirmMergeRegions(region.name, target.name))) return;
    const result = await form.write('/api/manage/world/regions/merge', 'POST', {
      source: region.id,
      sourceRevision: region.revision,
      destination: target.id,
      destinationRevision: target.revision,
    });
    if (result.ok) combined(target.id);
  }
  if (!others.length) return null;
  return (
    <section className="region-merge">
      <SelectField
        label={copy.combineWith}
        value={destination}
        data-editor-navigation
        onChange={(event) => setDestination(event.target.value as WorldRegion['id'] | '')}
      >
        <option value="">{copy.chooseRegion}</option>
        {others.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </SelectField>
      <button
        type="button"
        disabled={!target || form.pending || editor?.dirty}
        onClick={() => void merge()}
      >
        {copy.combineRegions}
      </button>
      <SaveStatus {...form} />
    </section>
  );
}

function RegionForm({ region, refresh }: { region: WorldRegion; refresh: () => void }) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  const [weights, setWeights] = useState(region.localeWeights);
  async function save(data: FormData) {
    const result = await form.write(`/api/manage/world/regions/${region.id}`, 'PUT', {
      name: data.get('name'),
      revision: region.revision,
      localeWeights: weights,
    });
    if (result.ok) {
      editor?.mark(false);
      refresh();
    }
  }
  return (
    <FormPanel
      submit={(data) => void save(data)}
      pending={form.pending}
      change={() => editor?.mark(true)}
      status={<SaveStatus {...form} />}
    >
      <label>
        {copy.regionName}
        <input name="name" defaultValue={region.name} maxLength={120} required />
      </label>
      <fieldset>
        <legend>{copy.regionalDemographics}</legend>
        <DemographicSliders value={weights} change={setWeights} />
      </fieldset>
    </FormPanel>
  );
}
