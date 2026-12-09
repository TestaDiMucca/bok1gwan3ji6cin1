import { Navigate, useLocation } from 'react-router';
import { ManagementPage, FormPanel, SaveStatus } from '#components/management/forms';
import { useEditorSession } from '#components/management/session';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementWrite } from '#hooks/use-management';
import type { EditorSession } from '#models/management';

export function SignInPage() {
  const { session, setSession } = useEditorSession();
  const form = useManagementWrite();
  const location = useLocation();
  const requested = (location.state as { back?: string } | null)?.back;
  const next = requested?.startsWith('/') && !requested.startsWith('//') ? requested : '/manage';
  if (session && !session.account.mustChange) return <Navigate to={next} replace />;
  const changing = Boolean(session?.account.mustChange);
  const title = changing ? copy.changePassword : copy.signIn;
  async function submit(data: FormData) {
    const result = await form.write<EditorSession>(
      `/api/manage/${changing ? 'password' : 'sign-in'}`,
      'POST',
      Object.fromEntries(data),
    );
    if (result.ok) setSession(result.result);
  }
  return (
    <ManagementPage title={title} showLinks={false} narrow>
      <FormPanel
        submit={(data) => void submit(data)}
        action={changing ? copy.save : copy.signIn}
        note={changing ? undefined : copy.setupHelp}
        pending={form.pending}
        status={<SaveStatus {...form} />}
      >
        {!changing && (
          <label>
            {copy.username}
            <input name="username" autoComplete="username" required />
          </label>
        )}
        <label>
          {changing ? copy.newPassword : copy.password}
          <input
            name="password"
            type="password"
            autoComplete={changing ? 'new-password' : 'current-password'}
            minLength={changing ? 12 : undefined}
            maxLength={128}
            required
          />
        </label>
      </FormPanel>
    </ManagementPage>
  );
}
