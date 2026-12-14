import { FarmAffiliation, type FarmClubChoice } from './farm-affiliation.tsx';
import { useState } from 'react';
import { ManagementPage, FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { SelectField, SwitchField } from '#components/ui/controls';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { farmCopy as copy } from '#copy/en/farms';
import type { FarmSettings } from '#models/farms';
import { IdentityMark } from '#components/portraits/appearance';
import { FarmRosterSlots, FarmStatus } from '#components/management/farm-status';

interface FarmWorldData {
  clubs: FarmClubChoice[];
  settings: FarmSettings;
  provisioning: readonly {
    parentTeamId: string;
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
  const read = useManagementRead<FarmWorldData>('/api/manage/farms');
  return (
    <ManagementPage title={copy.title} trail={[{ href: '/manage/world', label: 'World' }]}>
      {!read.data ? (
        <ReadStatus error={read.error} retry={read.refresh} />
      ) : (
        <>
          <FarmSchedule settings={read.data.settings} refresh={read.refresh} />
          <FarmAffiliation clubs={read.data.clubs} refresh={read.refresh} />
          <section className="league-panel management-panel">
            <h2>{copy.provisioning}</h2>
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
                  <strong>{row.farmName}</strong>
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

function FarmSchedule({ settings, refresh }: { settings: FarmSettings; refresh: () => void }) {
  const [enabled, setEnabled] = useState(settings.enabled);
  const [dailyTime, setDailyTime] = useState(settings.dailyTime);
  const form = useManagementWrite();
  async function save() {
    const result = await form.write('/api/manage/farms', 'PUT', {
      enabled,
      dailyTime,
      revision: settings.revision,
    });
    if (result.ok) refresh();
  }
  return (
    <FormPanel
      title={copy.schedule}
      action={copy.save}
      submit={() => void save()}
      pending={form.pending}
      status={<SaveStatus {...form} />}
    >
      <SwitchField checked={enabled} label={copy.enabled} onChange={setEnabled} />
      <label>
        {copy.dailyTime}
        <input
          type="time"
          value={dailyTime}
          onChange={(event) => setDailyTime(event.target.value)}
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
