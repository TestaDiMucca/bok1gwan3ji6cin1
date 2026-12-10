import { useState, type RefObject } from 'react';
import { Modal } from '#components/ui/dialog';
import { FormPanel, ReadStatus } from '#components/management/forms';
import { useManagementRead } from '#hooks/use-management';
import { publicationCopy as copy } from '#copy/en/season-publication';
import type {
  PublicationOptions,
  PublicationPeriod,
  PublicationPreview,
} from '#models/season-publication';
import { CalendarPreview } from './preview.tsx';

type DialogProps = {
  path: string;
  revision: number;
  options: PublicationOptions;
  busy: boolean;
  restoreFocus: RefObject<HTMLButtonElement | null>;
  close: () => void;
  confirm: (preview: PublicationPreview) => void;
  retracting: boolean;
  retract: () => void;
  error: string;
};

export function PublicationDialog(props: DialogProps) {
  const { options, busy, close, retracting, retract, error } = props;
  const [period, setPeriod] = useState<PublicationPeriod | null | undefined>(
    options.mode === 'constant' ? null : undefined,
  );
  const back =
    !retracting && period !== undefined && period !== null ? () => setPeriod(undefined) : undefined;
  const cancel = (
    <button type="button" disabled={busy} onClick={close}>
      {copy.cancel}
    </button>
  );
  return (
    <Modal
      className="management-editor"
      title={retracting ? copy.retract : copy.choose}
      busy={busy}
      restoreFocus={props.restoreFocus}
      onClose={close}
      back={back}
    >
      <div className="editor-screens">
        <div className="editor-screen">
          {retracting ? (
            <FormPanel
              pending={busy}
              action={copy.retract}
              submit={retract}
              secondaryAction={cancel}
              status={error && <p role="alert">{error}</p>}
            >
              <div className="management-wide">
                <p>{copy.retractConfirm}</p>
                {options.retractable?.partnerLeagueId && <p>{copy.retractPartner}</p>}
              </div>
            </FormPanel>
          ) : period === undefined ? (
            <FormPanel
              pending={busy}
              action={false}
              submit={() => {}}
              secondaryAction={cancel}
              status={error && <p role="alert">{error}</p>}
            >
              <div className="management-wide management-subtext">
                <p>{copy.catchUpNote}</p>
                <p>{copy.queueNote}</p>
              </div>
              <CalendarChoices options={options} busy={busy} choose={setPeriod} />
            </FormPanel>
          ) : (
            <PreviewStep {...props} period={period} />
          )}
        </div>
      </div>
    </Modal>
  );
}

function PreviewStep({
  path,
  revision,
  period,
  busy,
  close,
  confirm,
  error,
}: DialogProps & { period: PublicationPeriod | null }) {
  const query = new URLSearchParams({ revision: String(revision) });
  if (period) query.set('period', period);
  const read = useManagementRead<PublicationPreview>(`${path}/publication/preview?${query}`);
  const preview = read.refreshing ? undefined : read.data;
  return (
    <FormPanel
      pending={busy}
      action={copy.confirm}
      submitDisabled={!preview}
      submit={() => {
        if (preview) confirm(preview);
      }}
      secondaryAction={
        <>
          {error && (
            <button type="button" disabled={busy} onClick={read.refresh}>
              {copy.preview}
            </button>
          )}
          <button type="button" disabled={busy} onClick={close}>
            {copy.cancel}
          </button>
        </>
      }
      status={error && <p role="alert">{error}</p>}
    >
      <div className="management-wide">
        <h3>{copy.preview}</h3>
        {!preview && <ReadStatus error={read.error} retry={read.refresh} />}
        {preview && (
          <>
            {preview.openingDate && <p>{copy.date(preview.openingDate)}</p>}
            {preview.requestedOpeningDate &&
              preview.requestedOpeningDate !== preview.openingDate && (
                <p className="management-subtext">
                  {copy.requestedDate(preview.requestedOpeningDate)}
                </p>
              )}
            {!preview.ready && <p className="management-subtext">{copy.queueNote}</p>}
            <CalendarPreview value={preview} />
          </>
        )}
      </div>
    </FormPanel>
  );
}

function CalendarChoices({
  options,
  busy,
  choose,
}: {
  options: PublicationOptions;
  busy: boolean;
  choose: (period: PublicationPeriod) => void;
}) {
  return (
    <>
      <div className="management-fields management-wide">
        {options.choices.map((choice) => (
          <button
            type="button"
            key={choice.period}
            disabled={busy || !choice.valid}
            onClick={() => choose(choice.period)}
          >
            {choiceLabel(options.mode, choice.period)} ·{' '}
            {choiceDate(choice.openingDate, options.mode)}
            {choice.period === 'current' && ` · ${copy.catchUp}`}
          </button>
        ))}
      </div>
      {options.choices.some((choice) => !choice.valid) && (
        <p className="management-wide" role="alert">
          {copy.invalidOpening}
        </p>
      )}
    </>
  );
}
function choiceLabel(mode: PublicationOptions['mode'], period: PublicationPeriod) {
  if (mode === 'monthly') return period === 'current' ? copy.currentMonth : copy.nextMonth;
  return period === 'current' ? copy.currentYear : copy.nextYear;
}
function choiceDate(openingDate: string, mode: PublicationOptions['mode']) {
  if (!openingDate) return copy.invalidOpening;
  const value = openingDate.length === 7 ? `${openingDate}-01` : openingDate;
  return new Date(`${value}T12:00:00Z`).toLocaleDateString(undefined, {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
    ...(mode === 'real-time' ? { day: 'numeric' as const } : {}),
  });
}
