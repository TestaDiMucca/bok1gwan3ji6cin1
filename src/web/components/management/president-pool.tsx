import { useState } from 'react';
import { EditorSection } from '#components/management/editors/editor-section';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { FormPanel, SaveStatus } from '#components/management/forms';
import { DeferredPortrait } from '#components/portraits/deferred-portrait';
import { NonPlayerControls } from '#components/portraits/non-player-controls';
import { SelectField } from '#components/ui/controls';
import { useManagementWrite } from '#hooks/use-management';
import { governanceCopy as copy } from '#copy/en/governance';
import { editorCopy } from '#copy/en/editors';
import { generatePortrait, type PortraitRecipe } from '#data/portraits/catalog';
import { nonPlayerCatalogs } from '../../assets/portraits/catalog.ts';
import { presidentApproaches, type PresidentApproach } from '#models/league/governance';

export interface President {
  id: string;
  name: string;
  portrait: PortraitRecipe;
  approach: PresidentApproach;
  leagueId: string | null;
  revision: number;
}

export function PresidentPool({
  presidents,
  onSaved,
}: {
  presidents: President[];
  onSaved: () => void;
}) {
  return (
    <>
      <EditorSection title={copy.createPresident} action={copy.createPresident}>
        <PresidentForm onSaved={onSaved} />
      </EditorSection>
      <section className="league-panel">
        <h2>{copy.presidents}</h2>
        <ul className="management-list">
          {presidents.map((president) => (
            <li key={`${president.id}/${president.revision}`} className="management-entity-row">
              <strong>{president.name}</strong>
              <span className="management-subtext">{president.leagueId ?? copy.vacancy}</span>
              <EditorSection title={president.name} inline>
                <PresidentForm president={president} onSaved={onSaved} />
              </EditorSection>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function PresidentForm({ president, onSaved }: { president?: President; onSaved: () => void }) {
  const [portrait, setPortrait] = useState<PortraitRecipe>(
    () =>
      president?.portrait ?? {
        ...generatePortrait(nonPlayerCatalogs.m, Math.random),
        pool: 'm',
        cap: 'none',
      },
  );
  const write = useManagementWrite();
  const editor = useEditorNavigation();
  async function save(form: FormData) {
    const result = await write.write(
      `/api/manage/governance/presidents${president ? '/' + encodeURIComponent(president.id) : ''}`,
      president ? 'PUT' : 'POST',
      { ...Object.fromEntries(form), portrait, revision: president?.revision },
    );
    if (result.ok) {
      onSaved();
      editor?.saved();
    }
  }
  return (
    <FormPanel
      action={president ? undefined : copy.createPresident}
      submit={(form) => void save(form)}
      pending={write.pending}
      change={() => editor?.mark(true)}
      status={<SaveStatus error={write.error} pending={write.pending} />}
    >
      <label>
        {copy.name}
        <input name="name" defaultValue={president?.name} maxLength={120} required />
      </label>
      <SelectField
        label={copy.approach}
        name="approach"
        defaultValue={president?.approach ?? 'traditional'}
      >
        {presidentApproaches.map((approach) => (
          <option key={approach} value={approach}>
            {approach}
          </option>
        ))}
      </SelectField>
      <fieldset className="management-wide portrait-editor">
        <legend>{editorCopy.artwork}</legend>
        <DeferredPortrait recipe={portrait} label={copy.president} />
        <NonPlayerControls
          recipe={portrait}
          change={(next) => {
            setPortrait(next);
            editor?.mark(true);
          }}
        />
      </fieldset>
    </FormPanel>
  );
}
