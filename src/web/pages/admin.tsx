import { UploadSettingsForm } from '#components/management/upload-settings';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  EditPrompt,
  FormPanel,
  ManagementPage,
  ReadStatus,
  SaveStatus,
} from '#components/management/forms';
import { InstantRoundForm } from '#components/management/instant-round';
import { PlaybackDelayField } from '#components/management/playback-delay-field';
import { LeaguePlaybackSettings } from '#components/management/league-playback-settings';
import { adminCopy as copy } from '#copy/en/admin';
import { managementCopy as labels } from '#copy/en/management';
import { useManagementRead, useManagementWrite, useUnsavedEdits } from '#hooks/use-management';
import {
  playbackLimits,
  type PlaybackPacing,
  type PlaybackSettings,
  type WorldAdministration,
  type WorldMaintenanceResult,
} from '#models/admin';

const path = '/api/manage/admin';
const pacingFields = Object.keys(playbackLimits) as (keyof PlaybackPacing)[];
type MaintenanceAction = keyof typeof copy.actions;

export function AdminPage() {
  const read = useManagementRead<WorldAdministration>(path, true);
  const edits = useUnsavedEdits();
  return (
    <ManagementPage title={labels.admin} trail={[{ href: '/manage', label: labels.manage }]}>
      <EditPrompt blocker={edits.blocker} />
      {(!read.data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
      {read.data ? (
        <>
          <PlaybackForm
            settings={read.data.settings}
            changed={(dirty) => edits.mark('globalPlayback', dirty)}
            refresh={read.refresh}
          />
          <LeaguePlaybackSettings
            leagues={read.data.leagues}
            global={read.data.settings}
            refresh={read.refresh}
            refreshing={read.refreshing || Boolean(read.error)}
            dirty={Boolean(edits.dirty.leaguePlayback)}
            changed={(dirty) => edits.mark('leaguePlayback', dirty)}
          />
          <UploadSettingsForm settings={read.data.uploads} />
          {read.data.maintenanceAvailable && (
            <InstantRoundForm rounds={read.data.rounds} refresh={read.refresh} />
          )}
          <PlayerMaintenance />
          <ClubColorMaintenance />
          <SeasonMaintenance
            available={read.data.maintenanceAvailable}
            defaultSeed={read.data.defaultSeed}
            refresh={read.refresh}
          />
        </>
      ) : null}
    </ManagementPage>
  );
}

function ClubColorMaintenance() {
  const form = useManagementWrite();
  const [updated, setUpdated] = useState<number>();
  async function regenerate() {
    if (!window.confirm(copy.confirmClubColors)) return;
    setUpdated(undefined);
    const result = await form.write<{ updated: number }>(`${path}/club-colors`, 'POST', {});
    if (result.ok) setUpdated(result.result.updated);
  }
  return (
    <section className="league-panel management-panel">
      <h2>{copy.clubColors}</h2>
      <button type="button" disabled={form.pending} onClick={() => void regenerate()}>
        {copy.regenerateClubColors}
      </button>
      <SaveStatus pending={form.pending} error={form.error} />
      {updated !== undefined && <p role="status">{copy.updatedClubColors(updated)}</p>}
    </section>
  );
}

function PlayerMaintenance() {
  return (
    <section className="league-panel management-panel">
      <h2>{copy.playerTraits}</h2>
      <PlayerMaintenanceAction
        endpoint="traits"
        label={copy.regenerateTraits}
        help={copy.regenerateTraitsHelp}
        done={copy.regeneratedTraits}
      />
      <PlayerMaintenanceAction
        endpoint="secondary-positions"
        label={copy.backfillPositions}
        help={copy.backfillPositionsHelp}
        done={copy.backfilledPositions}
      />
    </section>
  );
}

function PlayerMaintenanceAction({
  endpoint,
  label,
  help,
  done,
}: {
  endpoint: string;
  label: string;
  help: string;
  done: (updated: number) => string;
}) {
  const form = useManagementWrite();
  const [updated, setUpdated] = useState<number>();
  async function regenerate() {
    setUpdated(undefined);
    const result = await form.write<{ updated: number }>(`${path}/${endpoint}`, 'POST', {});
    if (result.ok) setUpdated(result.result.updated);
  }
  return (
    <div>
      <p className="management-subtext">{help}</p>
      <button type="button" disabled={form.pending} onClick={() => void regenerate()}>
        {label}
      </button>
      <SaveStatus pending={form.pending} error={form.error} />
      {updated !== undefined && <p role="status">{done(updated)}</p>}
    </div>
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

function SeasonMaintenance({
  available,
  defaultSeed,
  refresh,
}: {
  available: boolean;
  defaultSeed: number;
  refresh: () => void;
}) {
  const [selected, select] = useState<MaintenanceAction>();
  const [backup, setBackup] = useState<string | null>();
  function finish(saved: string | null) {
    setBackup(saved);
    select(undefined);
    refresh();
  }
  return (
    <section className="league-panel management-panel">
      <h2>{copy.maintenance}</h2>
      <p className="management-subtext">{available ? copy.backupHelp : copy.unavailable}</p>
      {available && (
        <ul className="management-list">
          {(['reset', 'reseed'] as const).map((action) => (
            <li key={action}>
              <button
                type="button"
                onClick={() => {
                  setBackup(undefined);
                  select(action);
                }}
              >
                {copy.actions[action].title}
              </button>
              <span className="management-subtext">{copy.actions[action].description}</span>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <MaintenanceDialog
          action={selected}
          defaultSeed={defaultSeed}
          dismiss={() => select(undefined)}
          finish={finish}
        />
      )}
      {backup !== undefined && (
        <p role="status">{backup ? copy.completed(backup) : copy.resetWithoutBackup}</p>
      )}
    </section>
  );
}

function MaintenanceDialog({
  action,
  defaultSeed,
  dismiss,
  finish,
}: {
  action: MaintenanceAction;
  defaultSeed: number;
  dismiss: () => void;
  finish: (backup: string | null) => void;
}) {
  const { title, confirmation, description } = copy.actions[action];
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');
  const form = useManagementWrite();
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  function close() {
    dialog.current?.close();
    dismiss();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (form.pending || typed !== confirmation) return;
    const fields = new FormData(event.currentTarget);
    const selection =
      action === 'reseed' ? { seed: Number(fields.get('seed')), preset: fields.get('preset') } : {};
    const response = await form.write<WorldMaintenanceResult>(`${path}/maintenance`, 'POST', {
      action,
      confirmation: typed,
      skipBackup: fields.has('skipBackup'),
      ...selection,
    });
    if (response.ok) {
      dialog.current?.close();
      finish(response.result.backup);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="league-panel management-dialog"
      aria-labelledby="maintenance-title"
      aria-describedby="maintenance-description"
      onCancel={(event) => {
        event.preventDefault();
        if (!form.pending) close();
      }}
    >
      <h2 id="maintenance-title">{title}</h2>
      <p id="maintenance-description">{description}</p>
      <form onSubmit={(event) => void submit(event)}>
        <fieldset className="management-fields" disabled={form.pending}>
          {action === 'reset' && (
            <label className="management-wide">
              <span>
                <input name="skipBackup" type="checkbox" /> {copy.skipBackup}
              </span>
            </label>
          )}
          {action === 'reseed' && (
            <>
              <label>
                {labels.seed}
                <input
                  name="seed"
                  type="number"
                  min={0}
                  max={0xffffffff}
                  step={1}
                  defaultValue={defaultSeed}
                  required
                />
              </label>
              <label>
                {labels.seasonLength}
                <select name="preset" defaultValue="short">
                  <option value="short">{labels.short}</option>
                  <option value="full">{labels.full}</option>
                </select>
              </label>
            </>
          )}
          <label className="management-wide">
            {copy.confirm(confirmation)}
            <input
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              autoComplete="off"
              required
            />
          </label>
        </fieldset>
        <div className="management-actions">
          <button type="button" onClick={close} disabled={form.pending}>
            {copy.cancel}
          </button>
          <button type="submit" disabled={form.pending || typed !== confirmation}>
            {title}
          </button>
          <SaveStatus {...form} />
        </div>
      </form>
    </dialog>
  );
}
