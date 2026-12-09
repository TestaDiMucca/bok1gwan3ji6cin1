import { Link } from 'react-router';
import {
  EditPrompt,
  FormPanel,
  ManagementPage,
  ReadStatus,
  SaveStatus,
} from '#components/management/forms';
import { useEditorSession } from '#components/management/session';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead, useManagementWrite, useUnsavedEdits } from '#hooks/use-management';
import type { AccountSummary } from '#models/management';

export function ManageHome() {
  const { session, setSession } = useEditorSession();
  const form = useManagementWrite();
  async function signOut() {
    const result = await form.write('/api/manage/sign-out', 'POST', undefined);
    if (result.ok) setSession(null);
  }
  return (
    <ManagementPage title={copy.manage}>
      <section className="league-panel">
        <p>
          {session?.account.username} ·{' '}
          {session?.account.role === 'admin' ? copy.admin : copy.editor}
        </p>
        {session?.account.role === 'admin' && (
          <ul>
            <li>
              <Link to="/admin">{copy.admin}</Link>
            </li>
            <li>
              <Link to="/manage/world">{copy.editWorld}</Link>
            </li>
            <li>
              <Link to="/admin/accounts">{copy.accounts}</Link>
            </li>
          </ul>
        )}
        <button type="button" disabled={form.pending} onClick={() => void signOut()}>
          {copy.signOut}
        </button>
        <SaveStatus {...form} />
      </section>
    </ManagementPage>
  );
}

type AccountData = {
  accounts: AccountSummary[];
  activity: { id: number; actor: string; action: string; subject: string; at: number }[];
};

export function AccountsPage() {
  const read = useManagementRead<AccountData>('/api/manage/accounts');
  const changes = useUnsavedEdits();
  return (
    <ManagementPage title={copy.accounts}>
      <EditPrompt blocker={changes.blocker} />
      {!read.data ? (
        <ReadStatus error={read.error} retry={read.refresh} />
      ) : (
        <>
          <AccountForm changed={(dirty) => changes.mark('new', dirty)} refresh={read.refresh} />
          {read.data.accounts.map((account) => (
            <AccountForm
              key={`${account.id}:${account.revision}`}
              account={account}
              changed={(dirty) => changes.mark(account.id, dirty)}
              refresh={read.refresh}
            />
          ))}
          <section className="league-panel">
            <h2>{copy.activity}</h2>
            <ul>
              {read.data.activity.map(({ id, actor, action, subject, at }) => (
                <li key={id}>
                  <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleString()}</time>{' '}
                  · {actor} · {action} · {subject}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </ManagementPage>
  );
}

function AccountForm({
  account,
  changed,
  refresh,
}: {
  account?: AccountSummary;
  changed: (value: boolean) => void;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const { session, setSession } = useEditorSession();
  async function submit(values: FormData) {
    const result = await form.write(
      account ? `/api/manage/accounts/${account.id}` : '/api/manage/accounts',
      account ? 'PUT' : 'POST',
      {
        username: values.get('username'),
        role: values.get('role'),
        password: values.get('password') || undefined,
        disabled: values.has('disabled'),
        revision: account?.revision,
      },
    );
    if (result.ok) {
      changed(false);
      if (account?.id === session?.account.id) setSession(null);
      else refresh();
    }
  }
  return (
    <FormPanel
      title={account?.username ?? copy.createAccount}
      action={account ? copy.save : copy.createAccount}
      submit={(values) => void submit(values)}
      change={() => changed(true)}
      pending={form.pending}
      status={<SaveStatus {...form} />}
    >
      {!account && (
        <label>
          {copy.username}
          <input name="username" required maxLength={48} />
        </label>
      )}
      <label>
        {copy.accountRole}
        <select name="role" defaultValue={account?.role ?? 'editor'}>
          <option value="editor">{copy.editor}</option>
          <option value="admin">{copy.admin}</option>
        </select>
      </label>
      <label>
        {account ? copy.resetPassword : copy.temporaryPassword}
        <input
          key={String(form.saved)}
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required={!account}
        />
      </label>
      {account && (
        <label>
          {copy.disabled}
          <input name="disabled" type="checkbox" defaultChecked={account.disabled} />
        </label>
      )}
    </FormPanel>
  );
}
