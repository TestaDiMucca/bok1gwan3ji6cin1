import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AccountSummary } from '#models/management';
import type { WorldSummary } from '#models/world';
import { CreateWorld } from './create-world.tsx';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { MultiSelectDropdown } from '#components/ui/menu-controls';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { worldBasePath } from '#api/world-scope';
import { worldCopy as copy } from '#copy/en/worlds';
import { useWorldSaveSection } from './world-save.tsx';
interface Installation {
  worlds: WorldSummary[];
  accounts: AccountSummary[];
  grants: { worldId: string; accountId: string }[];
}
const path = '/api/installation';
export function InstallationPanel({
  currentOnly = false,
  beforeCreate,
}: {
  currentOnly?: boolean;
  beforeCreate?: ReactNode;
}) {
  const read = useManagementRead<Installation>(path);
  const [remove, selectRemove] = useState<WorldSummary>();
  if (!read.data) return <ReadStatus error={read.error} retry={read.refresh} />;
  const data = read.data;
  const current = worldBasePath().split('/')[2] ?? 'default';
  const worlds = currentOnly ? data.worlds.filter(({ id }) => id === current) : [];
  return (
    <>
      {!currentOnly && data.worlds.some((world) => world.id === current) && beforeCreate}
      {!currentOnly && <CreateWorld refresh={read.refresh} />}
      {currentOnly && !worlds.length && <p>{copy.none}</p>}
      {worlds.map((world) => (
        <WorldRow
          key={world.id}
          world={world}
          accounts={data.accounts}
          editors={data.grants
            .filter(({ worldId }) => worldId === world.id)
            .map(({ accountId }) => accountId)}
          refresh={read.refresh}
          remove={() => selectRemove(world)}
          currentOnly={currentOnly}
        />
      ))}
      {remove && (
        <DeleteWorld
          world={remove}
          cancel={() => selectRemove(undefined)}
          done={() => {
            selectRemove(undefined);
            if (remove.id === current) {
              const next = data.worlds.find(({ id }) => id !== remove.id);
              window.location.assign(next ? `/worlds/${next.id}/manage` : '/manage');
            } else read.refresh();
          }}
        />
      )}
    </>
  );
}
function WorldRow({
  world,
  accounts,
  editors,
  refresh,
  remove,
  currentOnly,
}: {
  world: WorldSummary;
  accounts: AccountSummary[];
  editors: string[];
  refresh: () => void;
  remove: () => void;
  currentOnly: boolean;
}) {
  const form = useManagementWrite();
  const [selected, setSelected] = useState(editors);
  const worldSave = useWorldSaveSection('editors', {
    validate: () => !form.pending,
    prepare: () => {
      const values = [...selected];
      return () => saveEditors(values);
    },
  });
  const choices = accounts.filter(({ role }) => role === 'editor');
  const canPause = world.status === 'running' || world.status === 'pausing';
  function action(kind: 'pause' | 'resume') {
    void form.write(`${path}/worlds/${world.id}/${kind}`, 'POST', {}).then((result) => {
      if (result.ok) refresh();
    });
  }
  async function saveEditors(values: string[]) {
    const result = await form.write(`${path}/worlds/${world.id}/editors`, 'PUT', {
      editors: values,
    });
    if (result.ok) {
      worldSave?.mark('editors', false);
      refresh();
    }
    return result.ok;
  }
  return (
    <section className="league-panel management-panel">
      <h2>{world.name}</h2>
      <p>{copy.status[world.status]}</p>
      {!currentOnly && (
        <p>
          <a href={`/worlds/${world.id}/manage/world`}>{copy.open}</a>
        </p>
      )}
      <div className="management-actions world-installation-actions">
        <button
          type="button"
          disabled={form.pending}
          onClick={() => action(canPause ? 'pause' : 'resume')}
        >
          {canPause ? copy.pause : copy.resume}
        </button>
        <button type="button" disabled={form.pending} onClick={remove}>
          {copy.remove}
        </button>
      </div>
      {currentOnly && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void saveEditors(selected);
          }}
        >
          <fieldset
            className="world-editors-fieldset"
            disabled={form.pending || worldSave?.pending}
          >
            <MultiSelectDropdown
              label={copy.editors}
              name="editors"
              summary={copy.selected(selected.length)}
              options={choices.map(({ id }) => id)}
              selected={selected}
              optionLabel={(id) => choices.find((account) => account.id === id)?.username ?? id}
              change={(values) => {
                setSelected(values);
                worldSave?.mark('editors', true);
              }}
            />
          </fieldset>
          {!worldSave && <button disabled={form.pending}>{copy.saveEditors}</button>}
        </form>
      )}
      <SaveStatus {...form} />
    </section>
  );
}
function DeleteWorld({
  world,
  cancel,
  done,
}: {
  world: WorldSummary;
  cancel: () => void;
  done: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const form = useManagementWrite();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="league-panel management-dialog"
      aria-labelledby="delete-world-heading"
      onCancel={(event) => {
        event.preventDefault();
        if (!form.pending) cancel();
      }}
    >
      <h2 id="delete-world-heading">
        {copy.remove}: {world.name}
      </h2>
      <p>{copy.warning}</p>
      <FormPanel
        action={copy.remove}
        pending={form.pending}
        status={<SaveStatus {...form} />}
        secondaryAction={
          <button type="button" onClick={cancel} disabled={form.pending}>
            {copy.cancel}
          </button>
        }
        submit={(fields) => {
          void form
            .write(`${path}/worlds/${world.id}`, 'DELETE', {
              confirmation: fields.get('confirmation'),
            })
            .then((result) => {
              if (result.ok) done();
            });
        }}
      >
        <label>
          {copy.confirmation}
          <input name="confirmation" required autoComplete="off" autoFocus />
        </label>
      </FormPanel>
    </dialog>
  );
}
