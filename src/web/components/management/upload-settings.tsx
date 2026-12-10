import { useState } from 'react';
import { artworkCopy as copy } from '#copy/en/artwork';
import { useManagementWrite } from '#hooks/use-management';
import type { UploadSettings } from '#models/artwork';
import { FormPanel, SaveStatus } from './forms.tsx';

const megabyte = 1_000_000;

export function UploadSettingsForm({ settings }: { settings: UploadSettings }) {
  const form = useManagementWrite();
  const [current, setCurrent] = useState(settings);
  async function submit(fields: FormData) {
    const result = await form.write<UploadSettings>('/api/manage/admin/uploads', 'PUT', {
      quotaBytes: Math.round(Number(fields.get('quota')) * megabyte),
      cleanupEnabled: fields.has('cleanup'),
    });
    if (result.ok) setCurrent(result.result);
  }
  const format = (value: number) => (value / megabyte).toFixed(2);
  return (
    <FormPanel
      title={copy.uploads}
      action={copy.saveUploads}
      submit={(fields) => void submit(fields)}
      status={<SaveStatus {...form} />}
      pending={form.pending}
    >
      <label className="upload-usage management-wide">
        {copy.usage(format(current.bytesUsed), format(current.quotaBytes))}
        <progress
          id="upload-usage-progress"
          aria-label={copy.uploads}
          max={Math.max(current.quotaBytes, 1)}
          value={Math.min(current.bytesUsed, current.quotaBytes)}
        />
      </label>
      <label>
        {copy.quota}
        <input
          name="quota"
          type="number"
          min="1"
          max="10000"
          step="0.001"
          defaultValue={current.quotaBytes / megabyte}
          required
        />
      </label>
      <label>
        <span>
          <input name="cleanup" type="checkbox" defaultChecked={current.cleanupEnabled} />{' '}
          {copy.cleanup}
        </span>
        <span className="management-subtext">{copy.cleanupHelp}</span>
      </label>
      <p className="management-wide management-subtext">
        {current.lastCleanup == null
          ? copy.neverCleaned
          : copy.lastCleanup(new Date(current.lastCleanup).toLocaleString())}
      </p>
    </FormPanel>
  );
}
