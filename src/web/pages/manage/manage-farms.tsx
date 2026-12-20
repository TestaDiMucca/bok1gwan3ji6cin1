import { FarmAffiliation, type FarmClubChoice } from './farm-affiliation.tsx';
import { useState } from 'react';
import {
  EditPrompt,
  ManagementPage,
  FormPanel,
  ReadStatus,
  SaveStatus,
} from '#components/management/forms';
import { SelectField, SwitchField } from '#components/ui/controls';
import { useManagementRead, useManagementWrite, useUnsavedEdits } from '#hooks/use-management';
import { farmCopy as copy } from '#copy/en/farms';
import type { FarmSettings } from '#models/farms';
import { IdentityMark } from '#components/portraits/appearance';
import { FarmRosterSlots, FarmStatus } from '#components/management/farm-status';
import { FarmAssignmentModal } from '#components/management/farms/farm-assignments';

interface FarmWorldData {
  clubs: FarmClubChoice[];
  settings: FarmSettings;
  provisioning: readonly {
    parentTeamId: string;
    farmTeamId: string;
    parentName: string;
    parentLogoId: string | null;
    parentPrimaryColor: string;
    parentSecondaryColor: string;
    farmName: string;
    status: string;
    completedPlayers: number;
    requiredPlayers: number;
    blockedReason?: string;
  }[];
  days: readonly { date: string; status: string; blockedReason?: string }[];
}

export function ManageFarmsPage() {
  const read = useManagementRead<FarmWorldData>('/api/manage/farms', true);
  const changes = useUnsavedEdits();
  return (
    <ManagementPage title={copy.title} trail={[{ href: '/manage/world', label: 'World' }]}>
      <EditPrompt blocker={changes.blocker} />
      {read.data && read.error && <ReadStatus error={read.error} retry={read.refresh} />}
      {!read.data ? (
        <ReadStatus error={read.error} retry={read.refresh} />
      ) : (
        <>
          <FarmSchedule
            settings={read.data.settings}
            refresh={read.refresh}
            changed={(dirty) => changes.mark('schedule', dirty)}
          />
          <FarmAffiliation
            clubs={read.data.clubs}
            refresh={read.refresh}
            changed={(dirty) => changes.mark('affiliation', dirty)}
          />
          <section className="league-panel management-panel">
            <div className="editor-summary-heading">
              <h2>{copy.provisioning}</h2>
              <RegenerateAllProspects refresh={read.refresh} />
            </div>
            <ul className="management-list">
              {read.data.provisioning.map((row) => (
                <li key={row.parentTeamId} className="farm-provisioning-row">
                  <span role="img" aria-label={row.parentName}>
                    <IdentityMark
                      kind="club"
                      identity={{
                        logoId: row.parentLogoId,
                        primaryColor: row.parentPrimaryColor,
                        secondaryColor: row.parentSecondaryColor,
                      }}
                    />
                  </span>
                  <FarmAssignmentModal
                    parentId={row.parentTeamId}
                    farmId={row.farmTeamId}
                    name={row.farmName}
                    refresh={read.refresh}
                  />
                  <FarmStatus status={row.status} />
                  <FarmRosterSlots
                    completed={row.completedPlayers}
                    required={row.requiredPlayers}
                  />
                  {row.blockedReason && <span role="status">{row.blockedReason}</span>}
                </li>
              ))}
            </ul>
          </section>
          <section className="league-panel management-panel">
            <h2>{copy.results}</h2>
            {read.data.days.length ? (
              <ul className="management-list">
                {read.data.days.map((day) => (
                  <li key={day.date}>
                    {day.date} · {day.status}
                    {day.blockedReason && <span role="status"> · {day.blockedReason}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{copy.noDays}</p>
            )}
          </section>
        </>
      )}
    </ManagementPage>
  );
}

function RegenerateAllProspects({ refresh }: { refresh: () => void }) {
  const write = useManagementWrite();
  const [result, setResult] = useState<{ updated: number; failed: number }>();
  async function regenerate() {
    if (!window.confirm(copy.confirmRegenerateAll)) return;
    setResult(undefined);
    const response = await write.write<{ updated: number; failed: number }>(
      '/api/manage/farms/regenerate',
      'POST',
      {},
    );
    if (response.ok) {
      setResult(response.result);
      refresh();
    }
  }
  return (
    <div className="management-actions">
      <button type="button" disabled={write.pending} onClick={() => void regenerate()}>
        {copy.regenerateAll}
      </button>
      <SaveStatus pending={write.pending} error={write.error} />
      {result && (
        <span role="status">
          {copy.regenerated(result.updated)}{' '}
          {result.failed > 0 && copy.regenerationFailed(result.failed)}
        </span>
      )}
    </div>
  );
}

function FarmSchedule({
  settings,
  refresh,
  changed,
}: {
  settings: FarmSettings;
  refresh: () => void;
  changed: (dirty: boolean) => void;
}) {
  const [draft, setDraft] = useState<{
    enabled: boolean;
    dailyTime: string;
    revision: number;
  }>();
  const [savedRevision, setSavedRevision] = useState<number>();
  const { enabled, dailyTime, revision } = draft ?? settings;
  const form = useManagementWrite();
  function update(values: Partial<Pick<FarmSettings, 'enabled' | 'dailyTime'>>) {
    setDraft({ enabled, dailyTime, revision, ...values });
    changed(true);
  }
  async function save() {
    const result = await form.write('/api/manage/farms', 'PUT', {
      enabled,
      dailyTime,
      revision,
    });
    if (result.ok) {
      setSavedRevision(settings.revision);
      setDraft(undefined);
      changed(false);
      refresh();
    }
  }
  return (
    <FormPanel
      title={copy.schedule}
      action={copy.save}
      submit={() => void save()}
      pending={form.pending || savedRevision === settings.revision}
      status={<SaveStatus {...form} />}
    >
      <SwitchField
        checked={enabled}
        label={copy.enabled}
        onChange={(value) => {
          update({ enabled: value });
        }}
      />
      <label>
        {copy.dailyTime}
        <input
          type="time"
          value={dailyTime}
          onChange={(event) => {
            update({ dailyTime: event.target.value });
          }}
        />
      </label>
      <SelectField label={copy.timeZone} value={settings.timeZone} disabled>
        <option value={settings.timeZone}>{settings.timeZone}</option>
      </SelectField>
      {settings.lastDate && (
        <p>
          {copy.lastRun}: {settings.lastDate} · {settings.lastOutcome}
        </p>
      )}
    </FormPanel>
  );
}
