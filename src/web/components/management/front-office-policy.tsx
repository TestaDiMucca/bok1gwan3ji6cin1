import { useState } from 'react';
import { frontOfficeQuirkCatalog, frontOfficeQuirksConflict } from '#models/front-office-quirks';
import {
  frontOfficeQuirkKeys,
  type FrontOfficeQuirk,
  type FrontOfficeQuirkKey,
} from '#models/front-office';
import { frontOfficeCopy, frontOfficeManagementCopy } from '#copy/en/front-office';
import { editorCopy } from '#copy/en/editors';
import { EditorSection } from '#components/management/editors/editor-section';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import type { ManagedCohesion } from '#models/cohesion';
import type { EffectiveFrontOfficePolicy } from '#models/front-office';
import { MultiSelectDropdown } from '#components/ui/menu-controls';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';

type FrontOfficeRead = {
  revision: number;
  quirks: readonly FrontOfficeQuirk[];
  effective: EffectiveFrontOfficePolicy;
  cohesion?: ManagedCohesion;
};

export function FrontOfficePolicySection({ teamId }: { teamId: string }) {
  const path = `/api/manage/teams/${teamId}/front-office-policy`;
  const read = useManagementRead<FrontOfficeRead>(path);
  return (
    <EditorSection
      title={frontOfficeManagementCopy.title}
      inline
      summary={
        read.data?.quirks.some(({ strength }) => strength > 0) && (
          <ul className="quirk-badges" aria-label={frontOfficeManagementCopy.title}>
            {read.data.quirks
              .filter(({ strength }) => strength > 0)
              .map(({ key }) => (
                <li key={key}>{frontOfficeCopy[key]}</li>
              ))}
          </ul>
        )
      }
      action={editorCopy.editSection(frontOfficeManagementCopy.title)}
      disabled={!read.data || read.refreshing || Boolean(read.error)}
    >
      {read.data ? (
        <FrontOfficeEditor
          key={read.data.revision}
          path={path}
          data={read.data}
          saved={read.refresh}
        />
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </EditorSection>
  );
}

function ManagedCohesionDetails({
  data,
  preference,
}: {
  data: ManagedCohesion;
  preference: number;
}) {
  return (
    <section className="management-wide">
      <h3>{frontOfficeManagementCopy.cohesionEstimate}</h3>
      <p>{frontOfficeManagementCopy.cohesionSummary(data.band, data.average, preference)}</p>
      <details>
        <summary>{frontOfficeManagementCopy.cohesionPlayers}</summary>
        <ul>
          {data.players.map(({ id, name, components: c }) => (
            <li key={id}>{frontOfficeManagementCopy.cohesionPlayer(name, c)}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function FrontOfficeEditor({
  path,
  data,
  saved,
}: {
  path: string;
  data: FrontOfficeRead;
  saved: () => void;
}) {
  const write = useManagementWrite();
  const editor = useEditorNavigation();
  const [selected, setSelected] = useState<FrontOfficeQuirk[]>(
    data.quirks.filter(({ strength }) => strength > 0),
  );
  async function save() {
    const result = await write.write(path, 'PUT', { revision: data.revision, quirks: selected });
    if (result.ok) {
      saved();
      editor?.saved();
    }
  }
  const keys = selected.map(({ key }) => key);
  return (
    <FormPanel
      submit={() => void save()}
      pending={write.pending}
      status={<SaveStatus {...write} />}
    >
      <div className="management-dropdown-field management-wide">
        <span>{frontOfficeManagementCopy.quirks}</span>
        <MultiSelectDropdown
          label={frontOfficeManagementCopy.quirks}
          summary={frontOfficeManagementCopy.selected(keys.length)}
          name="frontOfficeQuirks"
          options={frontOfficeQuirkKeys}
          selected={keys}
          optionLabel={(key) => frontOfficeCopy[key as FrontOfficeQuirkKey]}
          disabledOption={(key) =>
            !keys.includes(key as FrontOfficeQuirkKey) &&
            keys.some((other) => frontOfficeQuirksConflict(key as FrontOfficeQuirkKey, other))
          }
          change={(keys) => {
            setSelected(
              keys.map(
                (key) =>
                  selected.find((item) => item.key === key) ?? {
                    key: key as FrontOfficeQuirkKey,
                    strength: 0.5,
                  },
              ),
            );
            editor?.mark(true);
          }}
        />
      </div>
      {selected.map((quirk) => {
        const key = quirk.key;
        const range = frontOfficeQuirkCatalog.find((item) => item.key === key)!.strength;
        return (
          <label key={key}>
            {frontOfficeManagementCopy.strength(frontOfficeCopy[key])} · {quirk.strength.toFixed(2)}
            <input
              aria-label={frontOfficeManagementCopy.strength(frontOfficeCopy[key])}
              type="range"
              min={range[0]}
              max={range[1]}
              step="0.05"
              value={quirk.strength}
              onChange={(event) =>
                setSelected((current) =>
                  current.map((item) =>
                    item.key === key ? { ...item, strength: Number(event.target.value) } : item,
                  ),
                )
              }
            />
          </label>
        );
      })}
      {data.cohesion && (
        <ManagedCohesionDetails
          data={data.cohesion}
          preference={data.effective.cohesionPreference ?? 0}
        />
      )}
    </FormPanel>
  );
}
