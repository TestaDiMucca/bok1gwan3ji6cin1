import { useState } from 'react';
import { artworkCopy as copy } from '#copy/en/artwork';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { artworkFileLimit, type ArtworkKind, type UploadedArtwork } from '#models/artwork';
import { SelectField } from '#components/ui/controls';
import { SaveStatus } from '#components/management/forms';

export function ArtworkPicker({
  kind,
  current,
  change,
  busy,
}: {
  kind: ArtworkKind;
  current?: string | null;
  change: (artwork: UploadedArtwork | null) => void;
  busy: (value: boolean) => void;
}) {
  const upload = useManagementWrite();
  const path = `/api/manage/uploads?kind=${kind}`;
  const uploads = useManagementRead<UploadedArtwork[]>(path);
  const [error, setError] = useState('');
  async function select(file: File) {
    setError('');
    if (file.size > artworkFileLimit) {
      setError(copy.tooLarge);
      return;
    }
    busy(true);
    try {
      const response = await upload.write<UploadedArtwork>('/api/manage/uploads', 'POST', {
        kind,
        name: file.name,
        svg: await file.text(),
      });
      if (response.ok) {
        change(response.result);
        uploads.refresh();
      }
    } catch {
      setError(copy.readError);
    } finally {
      busy(false);
    }
  }
  return (
    <div className="portrait-upload">
      <label>
        {copy.upload}
        <input
          type="file"
          accept=".svg,image/svg+xml"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void select(file);
          }}
        />
      </label>
      {uploads.data && uploads.data.length > 0 && (
        <SelectField
          label={copy.recent}
          value=""
          onChange={(event) => {
            const selected = uploads.data?.find(({ id }) => id === event.target.value);
            if (selected) change(selected);
          }}
        >
          <option value="" disabled>
            {copy.choose}
          </option>
          {uploads.data.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </SelectField>
      )}
      {current && (
        <button type="button" onClick={() => change(null)}>
          {kind === 'portrait' ? copy.removePortrait : copy.remove}
        </button>
      )}
      <SaveStatus pending={upload.pending} error={error || upload.error} />
    </div>
  );
}
