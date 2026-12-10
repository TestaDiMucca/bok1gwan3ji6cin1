import { useRef, useState } from 'react';
import { useWorldSaveSection } from './worlds/world-save.tsx';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { PlaybackDelayField } from '#components/management/playback-delay-field';
import { SelectField } from '#components/ui/controls';
import { adminCopy as copy } from '#copy/en/admin';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { EditorSection } from '#components/management/editors/editor-section';
import { useEditorSession } from '#components/management/session';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import {
  leaguePlaybackFields,
  type LeaguePlaybackEntry,
  type LeaguePlaybackPacing,
  type WorldAdministration,
} from '#models/admin';

export function LeaguePlaybackSettings({
  leagues,
  global,
  changed,
  dirty,
  refresh,
  refreshing,
  leagueId,
}: {
  leagueId?: string;
  leagues: readonly LeaguePlaybackEntry[];
  global: LeaguePlaybackPacing;
  changed: (dirty: boolean) => void;
  dirty: boolean;
  refresh: () => void;
  refreshing: boolean;
}) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  const ref = useRef<HTMLFormElement>(null);
  const [selected, select] = useState('');
  const [lastSave, setLastSave] = useState<string>();
  const [reset, setReset] = useState(0);
  const league = leagueId
    ? leagues.find(({ id }) => id === leagueId)
    : (leagues.find(({ id }) => selected === id) ?? leagues[0]);
  const worldSave = useWorldSaveSection('leaguePlayback', {
    validate: () => !refreshing && !form.pending && Boolean(ref.current?.reportValidity()),
    prepare: () => {
      const fields = new FormData(ref.current!);
      return () => save(fields);
    },
  });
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
      editor?.saved();
    }
    return result.ok;
  }

  function discard() {
    changed(false);
    editor?.mark(false);
    setLastSave(undefined);
    setReset((next) => next + 1);
  }

  return (
    <FormPanel
      title={copy.leaguePlayback}
      formRef={ref}
      hideActions={Boolean(worldSave)}
      submit={(fields) => void save(fields)}
      change={() => changed(true)}
      status={lastSave === id && <SaveStatus {...form} />}
      pending={form.pending || refreshing || worldSave?.pending}
    >
      {!leagueId && (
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
      )}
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

export function LeaguePlaybackEditor({ leagueId }: { leagueId: string }) {
  const { session } = useEditorSession();
  if (session?.account.role !== 'admin') return null;
  return (
    <EditorSection title={copy.leaguePlayback}>
      <LeaguePlaybackRead leagueId={leagueId} />
    </EditorSection>
  );
}

function LeaguePlaybackRead({ leagueId }: { leagueId: string }) {
  const read = useManagementRead<WorldAdministration>('/api/manage/admin', true);
  const [dirty, changed] = useState(false);
  return (
    <>
      {(!read.data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
      {read.data && (
        <LeaguePlaybackSettings
          leagueId={leagueId}
          leagues={read.data.leagues}
          global={read.data.settings}
          changed={changed}
          dirty={dirty}
          refresh={read.refresh}
          refreshing={read.refreshing || Boolean(read.error)}
        />
      )}
    </>
  );
}
