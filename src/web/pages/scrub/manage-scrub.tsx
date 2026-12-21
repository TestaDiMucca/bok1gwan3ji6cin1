import { PlaybackDelayField } from '#components/management/playback-delay-field';
import type { ManagedScrubSettings } from '#models/scrub';
import { FormPanel, ManagementPage, ReadStatus, SaveStatus } from '#components/management/forms';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { scrubCopy as copy } from '#copy/en/scrub';
import { managementCopy } from '#copy/en/management';
import { EcosystemField } from '#components/management/ecosystem-field';

export function ManageScrubPage() {
  const read = useManagementRead<ManagedScrubSettings>('/api/manage/scrub', true);
  const form = useManagementWrite();
  async function save(fields: FormData) {
    if (!read.data) return;
    const result = await form.write('/api/manage/scrub', 'PUT', {
      revision: read.data.revision,
      enabled: fields.get('enabled') === 'on',
      time: fields.get('time'),
      ecosystem: fields.get('ecosystem'),
      pitchMs:
        fields.get('leaguePitchMs') === ''
          ? null
          : Math.round(Number(fields.get('leaguePitchMs')) * 1000),
    });
    if (result.ok) read.refresh();
  }
  return (
    <ManagementPage
      title={copy.settings}
      trail={[
        { href: '/manage', label: managementCopy.manage },
        { href: '/manage/leagues', label: managementCopy.leagues },
      ]}
    >
      {read.data ? (
        <FormPanel
          key={read.data.revision}
          submit={(fields) => void save(fields)}
          pending={form.pending || read.refreshing}
          status={<SaveStatus {...form} />}
        >
          <label>
            <span>
              <input type="checkbox" name="enabled" defaultChecked={read.data.enabled} />{' '}
              {copy.enabled}
            </span>
          </label>
          <label>
            {copy.time}
            <input type="time" name="time" defaultValue={read.data.time} required />
          </label>
          <p>{read.data.timeZone}</p>
          <EcosystemField value={read.data.ecosystem} />
          <PlaybackDelayField
            field="leaguePitchMs"
            value={read.data.pitchMs}
            global={read.data.pitchBaselineMs}
          />
        </FormPanel>
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
      {read.data && read.error && <ReadStatus error={read.error} retry={read.refresh} />}
    </ManagementPage>
  );
}
