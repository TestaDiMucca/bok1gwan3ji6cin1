import { useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import type { Blocker } from 'react-router';
import { NavLink } from 'react-router';
import { Breadcrumb, type BreadcrumbLink } from '#components/navigation/breadcrumb';
import { managementCopy as copy } from '#copy/en/management';
import '#styles/management.css';

export function ManagementPage({
  title,
  children,
  showLinks = true,
  trail,
  narrow,
}: {
  title: string;
  children: ReactNode;
  showLinks?: boolean;
  trail?: readonly BreadcrumbLink[];
  narrow?: boolean;
}) {
  return (
    <main
      id="main-content"
      className={narrow ? 'management-page management-narrow' : 'management-page'}
      tabIndex={-1}
    >
      <header className="league-heading management-heading">
        {trail && <Breadcrumb links={trail} current={title} />}
        <h1>{title}</h1>
      </header>
      {showLinks && (
        <nav className="league-nav" aria-label={copy.manage}>
          <NavLink to="/manage" end>
            {copy.manage}
          </NavLink>
          <NavLink to="/manage/leagues">{copy.leagues}</NavLink>
          <NavLink to="/manage/players">{copy.players}</NavLink>
        </nav>
      )}
      {children}
    </main>
  );
}

export function SaveStatus({
  pending,
  error,
  saved,
}: {
  pending?: boolean;
  error?: string;
  saved?: boolean;
}) {
  if (error) return <p role="alert">{error}</p>;
  return <p role="status">{pending ? copy.saving : saved ? copy.saved : ''}</p>;
}

export function ReadStatus({ error, retry }: { error?: string; retry: () => void }) {
  return error ? (
    <p role="alert">
      {error}{' '}
      <button type="button" onClick={retry}>
        {copy.retry}
      </button>
    </p>
  ) : (
    <p role="status">{copy.loading}</p>
  );
}

export function FormPanel({
  title,
  note,
  children,
  submit,
  change,
  pending,
  action = copy.save,
  status,
}: {
  title?: string;
  note?: string;
  children: ReactNode;
  submit: (data: FormData) => void;
  change?: () => void;
  pending?: boolean;
  action?: string;
  status?: ReactNode;
}) {
  function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending) submit(new FormData(event.currentTarget));
  }
  return (
    <section className="league-panel management-panel">
      {title && <h2>{title}</h2>}
      {note && <p className="management-subtext">{note}</p>}
      <form onSubmit={handle} onChange={change}>
        <fieldset disabled={pending} className="management-fields">
          {children}
        </fieldset>
        <div className="management-actions">
          <button className="management-primary" disabled={pending}>
            {action}
          </button>
          {status}
        </div>
      </form>
    </section>
  );
}

export function EditPrompt({ blocker }: { blocker: Blocker }) {
  const ref = useRef<HTMLDialogElement>(null);
  const blocked = blocker.state === 'blocked';
  useEffect(() => {
    const dialog = ref.current;
    if (blocked) dialog?.showModal();
    return () => dialog?.close();
  }, [blocked]);
  if (blocker.state !== 'blocked') return null;
  const stay = () => {
    ref.current?.close();
    blocker.reset();
  };
  const leave = () => {
    ref.current?.close();
    blocker.proceed();
  };
  return (
    <dialog
      ref={ref}
      className="league-panel management-dialog"
      aria-labelledby="discard-title"
      onCancel={(event) => {
        event.preventDefault();
        stay();
      }}
    >
      <h2 id="discard-title">{copy.discard}</h2>
      <p>{copy.unsaved}</p>
      <button type="button" onClick={stay}>
        {copy.cancel}
      </button>{' '}
      <button type="button" onClick={leave}>
        {copy.leave}
      </button>
    </dialog>
  );
}
