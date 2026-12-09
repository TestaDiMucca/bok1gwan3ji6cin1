import { useState } from 'react';
import { FormPanel, SaveStatus } from '#components/management/forms';
import { PlaybackDelayField } from '#components/management/playback-delay-field';
import { SelectField } from '#components/ui/controls';
import { adminCopy as copy } from '#copy/en/admin';
import { useManagementWrite } from '#hooks/use-management';
import {
  leaguePlaybackFields,
  type LeaguePlaybackEntry,
  type LeaguePlaybackPacing,
} from '#models/admin';

export function LeaguePlaybackSettings({
  leagues,
  global,
  changed,
  dirty,
  refresh,
  refreshing,
}: {
  leagues: readonly LeaguePlaybackEntry[];
  global: LeaguePlaybackPacing;
  changed: (dirty: boolean) => void;
  dirty: boolean;
  refresh: () => void;
  refreshing: boolean;
}) {
  const form = useManagementWrite();
  const [selected, select] = useState('');
  const [lastSave, setLastSave] = useState<string>();
  const [reset, setReset] = useState(0);
  const league = leagues.find(({ id }) => selected === id) ?? leagues[0];
  if (!league)
    return (
      <section className="league-panel management-panel">
        <h2>{copy.leaguePlayback}</h2>
        <p className="management-subtext">{copy.noPlaybackLeagues}</p>
      </section>
    );
  const { id, revision } = league;

  async function save(fields: FormData) {
    const overrides = Object.fromEntries(
      leaguePlaybackFields.map((key) => {
        const value = String(fields.get(key) ?? '');
        return [key, value === '' ? null : Math.round(Number(value) * 1000)];
      }),
    );
    setLastSave(id);
    const result = await form.write(
      `/api/manage/admin/playback/leagues/${encodeURIComponent(id)}`,
      'PUT',
      { ...overrides, revision },
    );
    if (result.ok) {
      changed(false);
      refresh();
    }
  }

  function discard() {
    changed(false);
    setLastSave(undefined);
    setReset((next) => next + 1);
  }

  return (
    <FormPanel
      title={copy.leaguePlayback}
      note={copy.leaguePlaybackHelp}
      submit={(fields) => void save(fields)}
      change={() => changed(true)}
      status={lastSave === id && <SaveStatus {...form} />}
      pending={form.pending || refreshing}
    >
      <SelectField
        label={copy.playbackLeague}
        value={id}
        disabled={dirty}
        onChange={(event) => {
          event.stopPropagation();
          setLastSave(undefined);
          select(event.target.value);
        }}
      >
        {leagues.map((entry) => (
          <option key={entry.id} value={entry.id}>
            {entry.name}
          </option>
        ))}
      </SelectField>
      {leaguePlaybackFields.map((field) => (
        <PlaybackDelayField
          key={`${id}:${field}:${revision}:${reset}`}
          field={field}
          value={league[field]}
          global={global[field]}
        />
      ))}
      {dirty && (
        <button type="button" onClick={discard}>
          {copy.discardPlayback}
        </button>
      )}
    </FormPanel>
  );
}
