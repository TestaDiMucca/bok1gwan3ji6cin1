import { useEditorBusy } from './editors/editor-dialog.tsx';
import { useEditorSession } from './session.tsx';
import { BreadcrumbPageHeader, PageLayout } from '#components/layout/page';
import {
  cloneElement,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { Blocker } from 'react-router';
import { NavLink, Link, useLocation } from 'react-router';
import type { BreadcrumbLink } from '#components/navigation/breadcrumb';
import { managementCopy as copy } from '#copy/en/management';
import '#styles/management.css';
import { LoadingStatus } from '#components/ui/loading-status';
import { Notify } from '#components/ui/notify';
import { farmCopy } from '#copy/en/farms';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';

export function ActionExplanation({ reason, children }: { reason?: string; children: ReactNode }) {
  if (!reason) return children;
  return (
    <TooltipScope>
      <FieldTooltip label="" text={reason}>
        <span className="disabled-action-tooltip" tabIndex={0} aria-label={reason}>
          {children}
        </span>
      </FieldTooltip>
    </TooltipScope>
  );
}

export function ManagementPage({
  title,
  children,
  showLinks = true,
  trail,
  breadcrumbCurrent,
  narrow,
  titleLeading,
}: {
  title: string;
  children: ReactNode;
  showLinks?: boolean;
  trail?: readonly BreadcrumbLink[];
  breadcrumbCurrent?: string;
  narrow?: boolean;
  titleLeading?: ReactNode;
}) {
  const { session } = useEditorSession();
  const { pathname } = useLocation();
  const charactersActive = [
    '/manage/players',
    '/manage/managers',
    '/manage/coaches',
    '/manage/characters',
    '/manage/world/civic',
  ].some((path) => pathname === path || pathname.startsWith(path + '/'));
  const leaguesActive = pathname.startsWith('/manage/leagues') || pathname === '/manage/scrub';
  const links = trail ?? [];
  const ancestors =
    showLinks && title !== copy.manage && !links.some(({ href }) => href === '/manage')
      ? [{ href: '/manage', label: copy.manage }, ...links]
      : links;
  return (
    <PageLayout className={narrow ? 'management-page management-narrow' : 'management-page'}>
      <BreadcrumbPageHeader
        className="management-heading"
        links={ancestors}
        current={breadcrumbCurrent ?? title}
      >
        <div className="entity-title-row">
          {titleLeading}
          <h1>{title}</h1>
        </div>
      </BreadcrumbPageHeader>
      {showLinks && (
        <nav className="league-nav" aria-label={copy.manage}>
          <NavLink to="/manage" end>
            {copy.manage}
          </NavLink>
          {session?.account.role === 'admin' && (
            <Link
              to="/manage/world"
              aria-current={
                (pathname === '/manage/world' || pathname.startsWith('/manage/world/')) &&
                !charactersActive
                  ? 'page'
                  : undefined
              }
            >
              {copy.world}
            </Link>
          )}
          <Link to="/manage/leagues" aria-current={leaguesActive ? 'page' : undefined}>
            {copy.leagues}
          </Link>
          <NavLink to="/manage/teams">{copy.teams}</NavLink>
          <Link to="/manage/characters" aria-current={charactersActive ? 'page' : undefined}>
            {copy.characters}
          </Link>
          {session?.account.role === 'admin' && (
            <NavLink to="/manage/farms">{farmCopy.title}</NavLink>
          )}
        </nav>
      )}
      {children}
    </PageLayout>
  );
}

export function SaveStatus({
  pending,
  error,
  saved,
  fields,
}: {
  pending?: boolean;
  error?: string;
  saved?: boolean;
  fields?: Record<string, string>;
}) {
  const [inDialog, setInDialog] = useState(false);
  return (
    <>
      <span hidden ref={(node) => setInDialog(Boolean(node?.closest('dialog, [role="dialog"]')))} />
      {inDialog && error && !Object.keys(fields ?? {}).length && <p role="alert">{error}</p>}
      <Notify
        kind="error"
        message={inDialog || Object.keys(fields ?? {}).length ? undefined : error}
      />
      <Notify message={!error && !pending && saved ? copy.saved : undefined} />
    </>
  );
}

/** Connects a named control to its server validation message. */
export function FieldError({
  name,
  fields,
  children,
}: {
  name: string;
  fields?: Record<string, string>;
  children: ReactElement<{ id?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }>;
}) {
  const id = useId();
  const error = fields?.[name];
  return (
    <>
      {cloneElement(children, {
        id,
        'aria-invalid': Boolean(error),
        'aria-describedby': error ? `${id}-error` : undefined,
      })}
      {error && (
        <span id={`${id}-error`} className="field-error">
          {error}
        </span>
      )}
    </>
  );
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
    <LoadingStatus>{copy.loading}</LoadingStatus>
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
  secondaryAction,
  submitDisabled = false,
  submitDisabledReason,
  noValidate = false,
  status,
  formRef,
  hideActions = false,
  fields,
}: {
  title?: string;
  note?: string;
  children: ReactNode;
  submit: (data: FormData) => void;
  change?: () => void;
  pending?: boolean;
  action?: string | false;
  secondaryAction?: ReactNode;
  submitDisabled?: boolean;
  submitDisabledReason?: string;
  noValidate?: boolean;
  status?: ReactNode;
  formRef?: React.RefObject<HTMLFormElement | null>;
  hideActions?: boolean;
  fields?: Record<string, string>;
}) {
  useEditorBusy(Boolean(pending));
  const summary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (fields && Object.keys(fields).length) summary.current?.focus();
  }, [fields]);
  function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!hideActions && !pending && !submitDisabled) submit(new FormData(event.currentTarget));
  }
  return (
    <section className="league-panel management-panel">
      {title && <h2>{title}</h2>}
      {note && <p className="management-subtext">{note}</p>}
      <form
        ref={formRef}
        noValidate={noValidate}
        onSubmit={handle}
        onChange={(event) => {
          const owner = (event.target as HTMLElement).closest('form');
          if (!owner || owner === event.currentTarget) change?.();
        }}
      >
        {fields && Object.keys(fields).length > 0 && (
          <div ref={summary} tabIndex={-1} className="field-error-summary">
            <p>{copy.fieldErrors}</p>
            <ul>
              {Object.entries(fields).map(([name, message]) => (
                <li key={name}>
                  <button
                    type="button"
                    onClick={() => {
                      const form = summary.current?.closest('form');
                      const field = form?.elements.namedItem(name);
                      if (field instanceof HTMLElement) field.focus();
                    }}
                  >
                    {message}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <fieldset disabled={pending} className="management-fields">
          {children}
        </fieldset>
        {!hideActions ? (
          <div className="management-actions">
            {action !== false && (
              <ActionExplanation
                reason={submitDisabled || pending ? submitDisabledReason : undefined}
              >
                <button className="management-primary" disabled={pending || submitDisabled}>
                  {action}
                </button>
              </ActionExplanation>
            )}
            {secondaryAction}
            {status}
          </div>
        ) : (
          status
        )}
      </form>
    </section>
  );
}

export function ManagementToolRow({
  label,
  description,
  options,
  onActivate,
  pending,
  disabled,
  status,
}: {
  label: string;
  description: string;
  options?: ReactNode;
  onActivate: () => void;
  pending?: boolean;
  disabled?: boolean;
  status?: ReactNode;
}) {
  useEditorBusy(Boolean(pending));
  return (
    <li className="management-tool-row">
      <button type="button" onClick={onActivate} disabled={pending || disabled}>
        {label}
      </button>
      <div className="management-tool-options">{options}</div>
      <div className="management-tool-description">
        <p className="management-subtext">{description}</p>
        {status}
      </div>
    </li>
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
