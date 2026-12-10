import { EditorSection } from '#components/management/editors/editor-section';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { FormPanel, SaveStatus } from '#components/management/forms';
import { cityCopy as copy } from '#copy/en/cities';
import { useManagementWrite } from '#hooks/use-management';
import type { WorldRegion } from '#models/world-enrichment';
import { useState } from 'react';
import { DemographicSliders } from '#components/cities/demographics/demographic-sliders';

export function RegionSettings({
  regions,
  refresh,
}: {
  regions: readonly WorldRegion[];
  refresh: () => void;
}) {
  return (
    <section className="league-panel management-panel">
      <h2>{copy.regionSettings}</h2>
      <ul className="management-list">
        {regions.map((region) => (
          <li key={region.id}>
            <strong>{region.name}</strong>{' '}
            <EditorSection
              inline
              iconOnly
              title={region.name}
              action={copy.editRegion(region.name)}
            >
              <RegionForm region={region} refresh={refresh} />
            </EditorSection>
          </li>
        ))}
      </ul>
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
      editor?.saved();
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
