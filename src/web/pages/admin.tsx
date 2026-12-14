import { UploadSettingsForm } from '#components/management/upload-settings';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ManagementToolRow, ReadStatus, SaveStatus } from '#components/management/forms';
import { CatchUpForm } from '#components/management/catch-up';
import { InstantRoundForm } from '#components/management/instant-round';
import { adminCopy as copy } from '#copy/en/admin';
import { managementCopy as labels } from '#copy/en/management';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { type WorldAdministration, type WorldMaintenanceResult } from '#models/admin';
import { Link } from 'react-router';
import { exhibitionCopy } from '#copy/en/exhibition';
import { portraitCopy } from '#copy/en/portraits';
import { Notify } from '#components/ui/notify';
import { offseasonSimulatorCopy } from '#copy/en/offseason-simulator/copy';

const path = '/api/manage/admin';
type MaintenanceAction = keyof typeof copy.actions;

export function WorldMaintenance() {
  const read = useManagementRead<WorldAdministration>(path, true);
  return (
    <>
      {(!read.data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
      {read.data ? (
        <>
          <UploadSettingsForm settings={read.data.uploads} />
          <section className="league-panel management-panel" aria-labelledby="admin-tools-title">
            <h2 id="admin-tools-title">{copy.tools}</h2>
            <ul className="management-tool-list">
              <BackfillPanel />
              <InstantRoundForm rounds={read.data.rounds} refresh={read.refresh} />
              <CatchUpForm leagues={read.data.catchUpLeagues} refresh={read.refresh} />
              <PlayerMaintenance />
              <ClubColorMaintenance />
              <SeasonMaintenance
                available={read.data.maintenanceAvailable}
                defaultSeed={read.data.defaultSeed}
                refresh={read.refresh}
              />
            </ul>
          </section>
          <section
            className="league-panel management-panel"
            aria-labelledby="admin-other-tools-title"
          >
            <h2 id="admin-other-tools-title">{copy.otherTools}</h2>
            <ul className="management-list">
              {import.meta.env.DEV && (
                <li>
                  <Link to="/manage/offseason-simulator">{offseasonSimulatorCopy.title}</Link>
                </li>
              )}
              <li>
                <Link to="/exhibition/scenarios">{exhibitionCopy.playScenarios}</Link>
              </li>
              <li>
                <Link to="/exhibition/portraits">{portraitCopy.title}</Link>
              </li>
            </ul>
          </section>
        </>
      ) : null}
    </>
  );
}

function BackfillPanel() {
  const form = useManagementWrite();
  const [updated, setUpdated] = useState<number>();
  async function fill() {
    if (!window.confirm(labels.backfillConfirm)) return;
    setUpdated(undefined);
    const result = await form.write<{ updated: number }>(
      '/api/manage/players/defaults',
      'POST',
      {},
    );
    if (result.ok) setUpdated(result.result.updated);
  }
  return (
    <ManagementToolRow
      label={labels.backfill}
      description={labels.backfillHelp}
      onActivate={() => void fill()}
      pending={form.pending}
      status={
        updated !== undefined ? (
          <Notify message={labels.backfilled(updated)} />
        ) : (
          <SaveStatus {...form} />
        )
      }
    />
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
    <ManagementToolRow
      label={copy.clubColors}
      description={copy.clubColorsHelp}
      onActivate={() => void regenerate()}
      pending={form.pending}
      status={
        updated !== undefined ? (
          <Notify message={copy.updatedClubColors(updated)} />
        ) : (
          <SaveStatus {...form} />
        )
      }
    />
  );
}

function PlayerMaintenance() {
  const form = useManagementWrite();
  const [action, setAction] = useState<'traits' | 'secondary-positions'>('traits');
  const [updated, setUpdated] = useState<{
    action: 'traits' | 'secondary-positions';
    count: number;
  }>();
  const details =
    action === 'traits'
      ? {
          endpoint: 'traits',
          help: copy.regenerateTraitsHelp,
        }
      : {
          endpoint: 'secondary-positions',
          help: copy.backfillPositionsHelp,
        };
  async function run() {
    const selected = action;
    setUpdated(undefined);
    const result = await form.write<{ updated: number }>(`${path}/${details.endpoint}`, 'POST', {});
    if (result.ok) setUpdated({ action: selected, count: result.result.updated });
  }
  const status =
    updated === undefined ? (
      <SaveStatus {...form} />
    ) : (
      <Notify
        message={
          updated.action === 'traits'
            ? copy.regeneratedTraits(updated.count)
            : copy.backfilledPositions(updated.count)
        }
      />
    );
  return (
    <ManagementToolRow
      label={copy.playerTraits}
      description={details.help}
      options={
        <label>
          {copy.playerTraitAction}
          <select
            value={action}
            disabled={form.pending}
            onChange={(event) =>
              setAction(
                event.target.value === 'secondary-positions' ? 'secondary-positions' : 'traits',
              )
            }
          >
            <option value="traits">{copy.regenerateTraits}</option>
            <option value="secondary-positions">{copy.backfillPositions}</option>
          </select>
        </label>
      }
      onActivate={() => void run()}
      pending={form.pending}
      status={status}
    />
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
  const [action, setAction] = useState<MaintenanceAction>('reset');
  const [selected, select] = useState<MaintenanceAction>();
  const [backup, setBackup] = useState<string | null>();
  function finish(saved: string | null) {
    setBackup(saved);
    select(undefined);
    refresh();
  }
  return (
    <ManagementToolRow
      label={copy.maintenance}
      description={available ? copy.actions[action].description : copy.unavailable}
      options={
        available ? (
          <label>
            {copy.maintenanceAction}
            <select
              value={action}
              onChange={(event) => setAction(event.target.value === 'reseed' ? 'reseed' : 'reset')}
            >
              {(['reset', 'reseed'] as const).map((choice) => (
                <option key={choice} value={choice}>
                  {copy.actions[choice].title}
                </option>
              ))}
            </select>
          </label>
        ) : undefined
      }
      onActivate={() => {
        setBackup(undefined);
        select(action);
      }}
      disabled={!available}
      status={
        <>
          {selected && (
            <MaintenanceDialog
              action={selected}
              defaultSeed={defaultSeed}
              dismiss={() => select(undefined)}
              finish={finish}
            />
          )}
          {backup !== undefined && (
            <Notify message={backup ? copy.completed(backup) : copy.resetWithoutBackup} />
          )}
        </>
      }
    />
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
      aria-describedby="maintenance-description maintenance-backup-help"
      onCancel={(event) => {
        event.preventDefault();
        if (!form.pending) close();
      }}
    >
      <h2 id="maintenance-title">{title}</h2>
      <p id="maintenance-description">{description}</p>
      <p id="maintenance-backup-help">{copy.backupHelp}</p>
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
