import { useRef, useState, type ReactNode } from 'react';
import { useWorldSaveSection } from './worlds/world-save.tsx';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { PlaybackDelayField } from '#components/management/playback-delay-field';
import { SelectField } from '#components/ui/controls';
import { adminCopy as copy } from '#copy/en/admin';
import { managementCopy } from '#copy/en/management';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { EditorSection } from '#components/management/editors/editor-section';
import { useEditorSession } from '#components/management/session';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { RestHoursTimeline } from './worlds/rest-hours-timeline.tsx';
import { shiftRestTime } from './worlds/rest-hours-time.ts';
import {
  leaguePlaybackFields,
  type LeaguePlaybackEntry,
  type LeaguePlaybackPacing,
  type PlaybackSettings,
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
  constant,
}: {
  leagueId?: string;
  constant?: boolean;
  leagues: readonly LeaguePlaybackEntry[];
  global: LeaguePlaybackPacing & Pick<PlaybackSettings, 'restStart' | 'restEnd'>;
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
  const [clock] = useState(() => ({
    offset: new Date().getTimezoneOffset(),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  const [restOverride, setRestOverride] = useState(league?.restOverride ?? false);
  const [restStart, setRestStart] = useState(() =>
    shiftRestTime(
      league?.restOverride ? (league.restStart ?? null) : global.restStart,
      -clock.offset,
    ),
  );
  const [restEnd, setRestEnd] = useState(() =>
    shiftRestTime(league?.restOverride ? (league.restEnd ?? null) : global.restEnd, -clock.offset),
  );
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
      {
        ...overrides,
        revision,
        ...((constant ?? league?.constant)
          ? {
              restOverride,
              restStart: restOverride
                ? shiftRestTime(String(fields.get('restStart') ?? ''), clock.offset) || null
                : null,
              restEnd: restOverride
                ? shiftRestTime(String(fields.get('restEnd') ?? ''), clock.offset) || null
                : null,
            }
          : {}),
      },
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
      {(constant ?? league.constant) && (
        <>
          <h3 className="management-wide">{copy.restWindow}</h3>
          <label>
            <input
              type="checkbox"
              checked={restOverride}
              onChange={(event) => {
                setRestOverride(event.target.checked);
                changed(true);
              }}
            />{' '}
            {copy.restOverride}
          </label>
          {restOverride && (
            <>
              <label>
                {copy.restStart}
                <input
                  name="restStart"
                  type="time"
                  value={restStart}
                  onChange={(event) => setRestStart(event.target.value)}
                />
              </label>
              <label>
                {copy.restEnd}
                <input
                  name="restEnd"
                  type="time"
                  value={restEnd}
                  onChange={(event) => setRestEnd(event.target.value)}
                />
              </label>
            </>
          )}
          <RestHoursTimeline
            start={restOverride ? restStart : shiftRestTime(global.restStart, -clock.offset)}
            end={restOverride ? restEnd : shiftRestTime(global.restEnd, -clock.offset)}
            timeZone={clock.zone}
          />
        </>
      )}
      {dirty && (
        <button type="button" onClick={discard}>
          {copy.discardPlayback}
        </button>
      )}
    </FormPanel>
  );
}

export function LeaguePlaybackEditor({
  leagueId,
  constant,
  controls,
  editable = true,
}: {
  leagueId: string;
  constant: boolean;
  controls: ReactNode;
  editable?: boolean;
}) {
  const { session } = useEditorSession();
  if (!editable || session?.account.role !== 'admin')
    return (
      <div className="management-subsection">
        <h3>{managementCopy.leaguePlayback}</h3>
        {controls}
      </div>
    );
  return <LeaguePlaybackSection leagueId={leagueId} constant={constant} controls={controls} />;
}

function LeaguePlaybackSection({
  leagueId,
  constant,
  controls,
}: {
  leagueId: string;
  constant: boolean;
  controls: ReactNode;
}) {
  const read = useManagementRead<WorldAdministration>('/api/manage/admin', true);
  const league = read.data?.leagues.find(({ id }) => id === leagueId);
  const settings = read.data?.settings;
  const offset = new Date().getTimezoneOffset();
  return (
    <EditorSection
      title={managementCopy.leaguePlayback}
      inline
      inlineHeading
      action={copy.editLeaguePlayback}
      disabled={!league || read.refreshing || Boolean(read.error)}
      summary={
        <>
          {controls}
          {constant && league && settings && (
            <RestHoursTimeline
              start={shiftRestTime(
                league.restOverride ? (league.restStart ?? null) : settings.restStart,
                -offset,
              )}
              end={shiftRestTime(
                league.restOverride ? (league.restEnd ?? null) : settings.restEnd,
                -offset,
              )}
              timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
            />
          )}
        </>
      }
    >
      <LeaguePlaybackRead leagueId={leagueId} constant={constant} refresh={read.refresh} />
    </EditorSection>
  );
}

function LeaguePlaybackRead({
  leagueId,
  constant,
  refresh,
}: {
  leagueId: string;
  constant: boolean;
  refresh: () => void;
}) {
  const read = useManagementRead<WorldAdministration>('/api/manage/admin', true);
  const [dirty, changed] = useState(false);
  return (
    <>
      {(!read.data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
      {read.data && (
        <LeaguePlaybackSettings
          leagueId={leagueId}
          constant={constant}
          leagues={read.data.leagues}
          global={read.data.settings}
          changed={changed}
          dirty={dirty}
          refresh={() => {
            read.refresh();
            refresh();
          }}
          refreshing={read.refreshing || Boolean(read.error)}
        />
      )}
    </>
  );
}
