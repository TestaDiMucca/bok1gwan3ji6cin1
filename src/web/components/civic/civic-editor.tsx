import { useState } from 'react';
import { FormPanel, SaveStatus } from '#components/management/forms';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { ControlRow, SelectField } from '#components/ui/controls';
import { InterestSelect } from '#components/cities/interest-select';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { PortraitEditorLayout } from '#components/management/artwork/portrait-editor-layout';
import { editorCopy } from '#copy/en/editors';
import { portraitCopy } from '#copy/en/portraits';
import { generatePortrait } from '#data/portraits/catalog';
import { useFormChanges } from '#hooks/use-form-changes';
import { LayerControls } from '#components/portraits/layer-controls';
import { PalettePicker } from '#components/portraits/palette-picker';
import { civicCopy as copy } from '#copy/en/civic';
import {
  civicGenders,
  type CivicCity,
  type CivicFigure,
  type CivicGender,
} from '#models/world/civic';
import type { InterestOption } from '#models/world-enrichment';
import {
  civilianAccessories,
  civicOutfitPalette,
  civicOutfitPalettes,
  civicPortraitPool,
  fitCivilianPortrait,
  generateCivicOutfitPalette,
} from '#data/portraits/civilian';
import { useManagementWrite } from '#hooks/use-management';
import { portraitCatalogs } from '../../assets/portraits/catalog.ts';
import { CivicPortrait } from './civic-portrait.tsx';

const alternate = {
  jersey: { label: copy.clothing, choices: copy.clothes },
  cap: { label: copy.hat, choices: copy.hats },
};

export function CivicEditor({
  figure,
  cities,
  interests,
  saved,
}: {
  figure: CivicFigure;
  cities: readonly CivicCity[];
  interests: readonly InterestOption[];
  saved: (figure: CivicFigure) => void;
}) {
  const [draft, setDraft] = useState({
    name: figure.name,
    gender: figure.gender,
    hometownId: figure.hometown.id,
    interests: figure.interests,
    portrait: figure.portrait,
    starred: figure.starred ?? false,
    locked: figure.locked ?? false,
  });
  const editor = useEditorNavigation();
  const changes = useFormChanges();
  const form = useManagementWrite();
  const pool = civicPortraitPool(draft.gender);
  const palette = civicOutfitPalette(draft.portrait);
  function change(fields: Partial<typeof draft>) {
    setDraft((current) => ({ ...current, ...fields }));
    changes.mark('civic', true);
  }
  function changeGender(gender: CivicGender) {
    change({
      gender,
      portrait: fitCivilianPortrait(portraitCatalogs[civicPortraitPool(gender)], draft.portrait),
    });
  }
  async function submit() {
    const result = await form.write<CivicFigure>(
      `/api/manage/world/civic/${encodeURIComponent(figure.id)}`,
      'PUT',
      { ...draft, revision: figure.revision },
    );
    if (result.ok) {
      changes.mark('civic', false);
      saved(result.result);
      editor?.saved();
    }
  }
  return (
    <FormPanel
      submit={() => void submit()}
      pending={form.pending}
      status={<SaveStatus {...form} />}
    >
      <AccordionGroup defaultOpen={[editorCopy.identity]}>
        <AccordionSection title={editorCopy.identity}>
          <ControlRow>
            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={draft.starred}
                onChange={(event) => change({ starred: event.target.checked })}
              />
              {copy.starred}
            </label>
            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={draft.locked}
                onChange={(event) => change({ locked: event.target.checked })}
              />
              {copy.locked}
            </label>
          </ControlRow>
          <ControlRow className="management-wide">
            <label>
              {copy.name}
              <input
                name="name"
                value={draft.name}
                onChange={(event) => change({ name: event.target.value })}
                maxLength={120}
                required
              />
            </label>
            <SelectField
              label={copy.gender}
              value={draft.gender}
              onChange={(event) => changeGender(event.target.value as CivicGender)}
            >
              {civicGenders.map((gender) => (
                <option key={gender} value={gender}>
                  {copy.genders[gender]}
                </option>
              ))}
            </SelectField>
            <SelectField
              label={copy.hometown}
              value={draft.hometownId}
              onChange={(event) => change({ hometownId: event.target.value })}
            >
              {cities.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </SelectField>
          </ControlRow>
          <div className="management-dropdown-field">
            <span>{copy.interests}</span>
            <InterestSelect
              interests={interests}
              label={copy.interests}
              maxSelected={4}
              value={draft.interests}
              change={(next) => change({ interests: next })}
            />
          </div>
        </AccordionSection>
        <AccordionSection title={editorCopy.artwork}>
          <PortraitEditorLayout
            label={copy.portrait}
            preview={
              <CivicPortrait recipe={draft.portrait} gender={draft.gender} label={copy.portrait} />
            }
          >
            <LayerControls
              recipe={draft.portrait}
              pool={pool}
              alternate={alternate}
              managed
              change={(portrait) => change({ portrait: { ...draft.portrait, ...portrait } })}
            >
              <SelectField
                label={copy.outfitAccessory}
                value={draft.portrait.outfitAccessory}
                onChange={(event) => {
                  const outfitAccessory = civilianAccessories.find(
                    (id) => id === event.target.value,
                  );
                  if (outfitAccessory) change({ portrait: { ...draft.portrait, outfitAccessory } });
                }}
              >
                {civilianAccessories.map((id) => (
                  <option key={id} value={id}>
                    {copy.outfitAccessories[id]}
                  </option>
                ))}
              </SelectField>
            </LayerControls>
            <PalettePicker
              legend={copy.outfitColors}
              tones={civicOutfitPalettes}
              labels={copy.outfitPalettes}
              selected={palette}
              change={(outfitPalette) => change({ portrait: { ...draft.portrait, outfitPalette } })}
            />
            <button
              type="button"
              onClick={() =>
                change({
                  portrait: {
                    ...draft.portrait,
                    outfitPalette: generateCivicOutfitPalette(Math.random, palette),
                  },
                })
              }
            >
              {copy.randomizeOutfitColors}
            </button>
            <button
              type="button"
              onClick={() => {
                const base = generatePortrait(portraitCatalogs[pool], Math.random, draft.portrait);
                change({
                  portrait: {
                    ...draft.portrait,
                    ...base,
                    cap: draft.portrait.cap,
                    jersey: draft.portrait.jersey,
                    outfitAccessory: draft.portrait.outfitAccessory,
                  },
                });
              }}
            >
              {portraitCopy.randomize}
            </button>
          </PortraitEditorLayout>
        </AccordionSection>
      </AccordionGroup>
    </FormPanel>
  );
}
