import { useState } from 'react';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { LeaguePlaybackSettings } from '#components/management/league-playback-settings';
import { PlaybackDelayField } from '#components/management/playback-delay-field';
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

export function WorldPlaybackSettings({
  mark,
  dirty,
}: {
  mark: (id: string, dirty: boolean) => void;
  dirty: Readonly<Record<string, boolean>>;
}) {
  const read = useManagementRead<WorldAdministration>(path, true);
  return (
    <>
      {(!read.data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
      {read.data && (
        <>
          <PlaybackForm
            settings={read.data.settings}
            changed={(value) => mark('globalPlayback', value)}
            refresh={read.refresh}
          />
          <LeaguePlaybackSettings
            leagues={read.data.leagues}
            global={read.data.settings}
            refresh={read.refresh}
            refreshing={read.refreshing || Boolean(read.error)}
            dirty={Boolean(dirty.leaguePlayback)}
            changed={(value) => mark('leaguePlayback', value)}
          />
        </>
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
  const [revision, setRevision] = useState(settings.revision);

  async function save(fields: FormData) {
    const pacing = Object.fromEntries(
      pacingFields.map((key) => [key, Math.round(Number(fields.get(key)) * 1000)]),
    );
    const response = await form.write<PlaybackSettings>(`${path}/playback`, 'PUT', {
      ...pacing,
      revision,
    });
    if (response.ok) {
      setRevision(response.result.revision);
      changed(false);
      refresh();
    }
  }

  return (
    <FormPanel
      title={copy.playback}
      note={copy.playbackHelp}
      submit={(fields) => void save(fields)}
      change={() => changed(true)}
      status={<SaveStatus {...form} />}
      pending={form.pending}
    >
      {pacingFields.map((key) => (
        <PlaybackDelayField key={key} field={key} value={settings[key]} />
      ))}
    </FormPanel>
  );
}
