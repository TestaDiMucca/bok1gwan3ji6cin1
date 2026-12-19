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
        <>
          {read.data.cohesion && (
            <ManagedCohesionDetails
              data={read.data.cohesion}
              preference={read.data.effective.cohesionPreference ?? 0}
            />
          )}
          <FrontOfficeEditor
            key={read.data.revision}
            path={path}
            data={read.data}
            saved={read.refresh}
          />
        </>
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
    <section className="management-panel">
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
  const [selected, setSelected] = useState<FrontOfficeQuirk[]>([...data.quirks]);
  async function save() {
    const result = await write.write(path, 'PUT', { revision: data.revision, quirks: selected });
    if (result.ok) saved();
  }
  function toggle(key: FrontOfficeQuirkKey, enabled: boolean) {
    setSelected((current) =>
      enabled
        ? [
            ...current.filter(
              (quirk) =>
                quirk.key !== key &&
                (quirk.strength === 0 || !frontOfficeQuirksConflict(key, quirk.key)),
            ),
            { key, strength: 0.5 },
          ]
        : current.filter((quirk) => quirk.key !== key),
    );
  }
  return (
    <FormPanel
      submit={() => void save()}
      pending={write.pending}
      status={<SaveStatus {...write} />}
    >
      {frontOfficeQuirkKeys.map((key) => {
        const quirk = selected.find((item) => item.key === key);
        const range = frontOfficeQuirkCatalog.find((item) => item.key === key)!.strength;
        return (
          <label key={key} className="form-field">
            <span>
              <input
                type="checkbox"
                checked={Boolean(quirk && quirk.strength > 0)}
                disabled={
                  (!quirk || quirk.strength === 0) &&
                  selected.some(
                    (item) => item.strength > 0 && frontOfficeQuirksConflict(key, item.key),
                  )
                }
                onChange={(event) => toggle(key, event.target.checked)}
              />{' '}
              {frontOfficeCopy[key]}
            </span>
            {quirk && quirk.strength > 0 && (
              <input
                aria-label={`${frontOfficeCopy[key]} strength`}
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
            )}
          </label>
        );
      })}
    </FormPanel>
  );
}
