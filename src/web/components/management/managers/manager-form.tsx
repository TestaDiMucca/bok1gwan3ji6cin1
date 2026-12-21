import { useFormChanges } from '#hooks/use-form-changes';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { useState } from 'react';
import { FormPanel, SaveStatus } from '#components/management/forms';
import { NonPlayerControls } from '#components/portraits/non-player-controls';
import { DeferredPortrait as PlayerPortrait } from '#components/portraits/deferred-portrait';
import { MultiSelectDropdown } from '#components/ui/menu-controls';
import { managerCopy as copy } from '#copy/en/manager';
import { quirkCopy } from '#copy/en/quirks';
import { useManagementWrite } from '#hooks/use-management';
import {
  managerTraitKeys,
  neutralManagerTraits,
  type ManagedManager,
} from '#models/league/manager';
import { traitRating, traitScale } from '#helpers/trait-scale';
import { TraitRatingFields } from '#components/management/trait-rating-fields';
import { managerQuirkKeys, managerQuirksConflict, type ManagerQuirk } from '#models/manager-quirks';

export function ManagerForm({
  manager,
  path,
  refresh,
  creating = false,
}: {
  manager: ManagedManager;
  path: string;
  refresh: () => void;
  creating?: boolean;
}) {
  const form = useManagementWrite();
  const preview = useManagementWrite();
  const pending = form.pending || preview.pending;
  const changes = useFormChanges();
  const editor = useEditorNavigation();
  const [name, setName] = useState(manager.name);
  const [portrait, setPortrait] = useState(manager.portrait);
  const [ageLines, setAgeLines] = useState(manager.ageLines);
  const [quirks, setQuirks] = useState<readonly ManagerQuirk[]>(manager.quirks ?? []);
  const [traits, setTraits] = useState(manager.traits ?? neutralManagerTraits);
  const mark = () => changes.mark('manager', true);
  async function submit(fields: FormData) {
    const result = await form.write(path, creating ? 'POST' : 'PUT', {
      revision: manager.revision,
      name: fields.get('name'),
      portrait,
      ageLines,
      quirks,
      traits,
    });
    if (result.ok) {
      changes.mark('manager', false);
      refresh();
      editor?.saved();
    }
  }
  return (
    <>
      <FormPanel
        action={creating ? copy.create : undefined}
        submit={(fields) => void submit(fields)}
        change={mark}
        pending={pending}
        status={
          <SaveStatus pending={pending} error={form.error || preview.error} saved={form.saved} />
        }
      >
        <label>
          {copy.name}
          <input
            name="name"
            required
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {creating && (
          <button
            type="button"
            onClick={async () => {
              const result = await preview.write<{ firstName: string; lastName: string }>(
                '/api/manage/managers/preview',
                'GET',
                undefined,
              );
              if (result.ok) {
                setName(`${result.result.firstName} ${result.result.lastName}`);
                mark();
              }
            }}
          >
            {copy.generateName}
          </button>
        )}
        <fieldset className="management-wide portrait-editor">
          <legend>{copy.portrait}</legend>
          <div className="portrait-stage">
            <PlayerPortrait recipe={portrait} ageLines={ageLines} label={copy.portrait} />
          </div>
          <NonPlayerControls
            ageOverlay={{
              value: ageLines,
              change: (value) => {
                setAgeLines(value);
                mark();
              },
            }}
            recipe={portrait}
            change={(next) => {
              setPortrait(next);
              mark();
            }}
            managed
          />
        </fieldset>
        <fieldset className="management-fields manager-quirks">
          <legend>{quirkCopy.label}</legend>
          <MultiSelectDropdown
            name="quirks"
            label={quirkCopy.label}
            summary={quirkCopy.selected(quirks.length)}
            options={managerQuirkKeys}
            selected={quirks.map(({ key }) => key)}
            optionLabel={(key) => quirkCopy.manager[key as ManagerQuirk['key']]}
            disabledOption={(key) =>
              quirks.some(({ key: selected }) =>
                managerQuirksConflict(key as ManagerQuirk['key'], selected),
              )
            }
            change={(keys) => {
              setQuirks(
                keys.map(
                  (key) =>
                    quirks.find((quirk) => quirk.key === key) ?? {
                      key: key as ManagerQuirk['key'],
                      strength: 1,
                    },
                ),
              );
              mark();
            }}
          />
          {quirks.map(({ key, strength }) => (
            <label key={key}>
              {copy.strength(quirkCopy.manager[key])}
              <input
                type="number"
                min={0}
                max={1}
                step={0.01}
                required
                value={strength}
                onChange={(event) => {
                  setQuirks(
                    quirks.map((quirk) =>
                      quirk.key === key ? { key, strength: event.target.valueAsNumber } : quirk,
                    ),
                  );
                  mark();
                }}
              />
            </label>
          ))}
        </fieldset>
        <TraitRatingFields
          legend={copy.traits}
          fields={managerTraitKeys.map((key) => ({ key, label: copy.traitLabels[key] }))}
          values={traits}
          change={(key, score) => {
            if (!Number.isFinite(score)) return;
            const boundedScore = Math.max(traitScale.minimum, Math.min(traitScale.maximum, score));
            setTraits((current) => ({
              ...current,
              [key]: traitRating(boundedScore, current[key]) ?? 0,
            }));
            mark();
          }}
        />
      </FormPanel>
    </>
  );
}
