import { useRef, useState } from 'react';
import { useWorldSaveSection } from './world-save.tsx';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { PlaybackDelayField } from '#components/management/playback-delay-field';
import { RestHoursTimeline } from './rest-hours-timeline.tsx';
import { shiftRestTime } from './rest-hours-time.ts';
import { adminCopy as copy } from '#copy/en/admin';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import {
  playbackLimits,
  type PlaybackPacing,
  type PlaybackSettings,
  type WorldAdministration,
} from '#models/admin';

const path = '/api/manage/admin';
const pacingFields = Object.keys(playbackLimits) as (keyof PlaybackPacing)[];

export function WorldPlaybackSettings({ mark }: { mark: (id: string, dirty: boolean) => void }) {
  const read = useManagementRead<WorldAdministration>(path, true);
  return (
    <>
      {(!read.data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
      {read.data && (
        <PlaybackForm
          settings={read.data.settings}
          changed={(value) => mark('globalPlayback', value)}
          refresh={read.refresh}
        />
      )}
    </>
  );
}

function PlaybackForm({
  settings,
  changed,
  refresh,
}: {
  settings: PlaybackSettings;
  changed: (dirty: boolean) => void;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const ref = useRef<HTMLFormElement>(null);
  const [revision, setRevision] = useState(settings.revision);
  const [clock] = useState(() => ({
    offset: new Date().getTimezoneOffset(),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  const [restStart, setRestStart] = useState(() =>
    shiftRestTime(settings.restStart, -clock.offset),
  );
  const [restEnd, setRestEnd] = useState(() => shiftRestTime(settings.restEnd, -clock.offset));

  async function save(fields: FormData) {
    const pacing = Object.fromEntries(
      pacingFields.map((key) => [key, Math.round(Number(fields.get(key)) * 1000)]),
    );
    const response = await form.write<PlaybackSettings>(`${path}/playback`, 'PUT', {
      ...pacing,
      restStart: shiftRestTime(String(fields.get('restStart') ?? ''), clock.offset) || null,
      restEnd: shiftRestTime(String(fields.get('restEnd') ?? ''), clock.offset) || null,
      revision,
    });
    if (response.ok) {
      setRevision(response.result.revision);
      changed(false);
      refresh();
    }
    return response.ok;
  }
  const worldSave = useWorldSaveSection('globalPlayback', {
    validate: () => !form.pending && Boolean(ref.current?.reportValidity()),
    prepare: () => {
      const fields = new FormData(ref.current!);
      return () => save(fields);
    },
  });

  return (
    <FormPanel
      title={copy.playback}
      formRef={ref}
      hideActions={Boolean(worldSave)}
      submit={(fields) => void save(fields)}
      change={() => changed(true)}
      status={<SaveStatus {...form} />}
      pending={form.pending || worldSave?.pending}
    >
      {pacingFields.map((key) => (
        <PlaybackDelayField key={key} field={key} value={settings[key]} />
      ))}
      <h3 className="management-wide">{copy.restWindow}</h3>
      <label>
        {copy.restStart}
        <input
          name="restStart"
          type="time"
          value={restStart}
          onChange={(event) => setRestStart(event.currentTarget.value)}
        />
      </label>
      <label>
        {copy.restEnd}
        <input
          name="restEnd"
          type="time"
          value={restEnd}
          onChange={(event) => setRestEnd(event.currentTarget.value)}
        />
      </label>
      <RestHoursTimeline start={restStart} end={restEnd} timeZone={clock.zone} />
    </FormPanel>
  );
}
