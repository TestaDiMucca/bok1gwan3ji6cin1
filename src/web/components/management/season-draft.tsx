import { EditorSection } from './editors/editor-section.tsx';
import { EditorDrillIn, useEditorNavigation } from './editors/editor-dialog.tsx';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { editorCopy } from '#copy/en/editors';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { InlineToast, type ToastNotice } from '#components/ui/inline-toast';
import { Link } from 'react-router';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import type { ManagedLeague, ManagedTeam, SeasonDraft, WorldCity } from '#models/management';
import { FormPanel, ReadStatus, SaveStatus } from './forms.tsx';
import { CityOptions } from './club-fields.tsx';

type SeasonFormData = {
  league: ManagedLeague;
  draft: { revision: number; draft: SeasonDraft };
  clubs: ManagedTeam[];
  cities: WorldCity[];
};
type Preview = {
  games: number;
  slates: number;
  ready: boolean;
  partner?: string;
  partnerRevision: number | null;
  preview: {
    slate: number;
    away: string;
    home: string;
    scheduledAt: number | null;
    timeZone: string;
  }[];
};

export function SeasonDraftForm({
  data,
  changed,
  refresh,
  onPublished,
  locked,
  publishingBlocked,
  createClub,
}: {
  data: SeasonFormData;
  changed: (dirty: boolean) => void;
  refresh: () => void;
  onPublished: (season: number) => void;
  locked: boolean;
  publishingBlocked: boolean;
  createClub?: ReactNode;
}) {
  const { league, draft, clubs, cities } = data;
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const form = useManagementWrite();
  const calendar = useManagementWrite();
  const [calendarNotice, setCalendarNotice] = useState<ToastNotice | null>(null);
  const noticeSequence = useRef(0);
  useEffect(() => {
    if (calendar.error)
      setCalendarNotice({ sequence: ++noticeSequence.current, message: calendar.error });
    else setCalendarNotice(null);
  }, [calendar.error]);
  const leagues = useManagementRead<ManagedLeague[]>('/api/manage/leagues');
  const path = `/api/manage/leagues/${league.id}`;
  const busy = locked || form.pending || calendar.pending;
  async function save(fields: FormData) {
    const updated = draftFromForm(draft.draft, clubs, fields);
    const result = await form.write(`${path}/draft`, 'PUT', {
      draft: updated,
      revision: draft.revision,
    });
    if (result.ok) {
      setDirty(false);
      changed(false);
      refresh();
      return true;
    }
    return false;
  }
  async function calculate() {
    setPreview(undefined);
    const result = await calendar.write<Preview>(`${path}/preview`, 'GET', undefined);
    if (result.ok) setPreview(result.result);
  }
  async function publish() {
    if (!preview || !window.confirm(copy.publishConfirm)) return;
    const result = await calendar.write<{ season: number }>(`${path}/publish`, 'POST', {
      revision: draft.revision,
      partnerRevision: preview.partnerRevision,
    });
    if (result.ok) {
      setPreview(undefined);
      onPublished(result.result.season);
      refresh();
    }
  }
  return (
    <>
      <EditorSection
        title={copy.seasonDraft}
        disabled={locked}
        onClose={() => {
          setDirty(false);
          changed(false);
        }}
        summary={
          <ul className="management-list">
            {draft.draft.divisions.map((division) => (
              <li key={division.id}>
                {division.name} · {division.teams.length}
              </li>
            ))}
          </ul>
        }
      >
        <DraftEditorForm
          title={copy.seasonDraft}
          note={copy.nextSeason}
          pending={busy}
          save={save}
          change={() => {
            setDirty(true);
            setPreview(undefined);
            changed(true);
          }}
          status={<SaveStatus {...form} />}
        >
          <AccordionGroup defaultOpen={[editorCopy.calendarRules]}>
            <AccordionSection title={editorCopy.calendarRules}>
              <CalendarFields
                draft={draft.draft}
                partners={leagues.data?.filter(({ id, archived }) => id !== league.id && !archived)}
                partnerError={leagues.error}
                retryPartners={leagues.refresh}
              />
              <Rule
                name="designatedHitter"
                label={copy.dh}
                value={draft.draft.rules.designatedHitter}
              />
              <Rule
                name="regularSeasonAutomaticRunner"
                label={copy.regularRunner}
                value={draft.draft.rules.regularSeasonAutomaticRunner}
              />
              <Rule
                name="postseasonAutomaticRunner"
                label={copy.postseasonRunner}
                value={draft.draft.rules.postseasonAutomaticRunner}
              />
              <label>
                {copy.emergencyPitchingMargin}
                <input
                  type="number"
                  name="emergencyPitchingMargin"
                  min={1}
                  max={30}
                  defaultValue={draft.draft.rules.emergencyPitchingMargin ?? 8}
                  required
                />
              </label>
            </AccordionSection>
          </AccordionGroup>
          <DivisionFields
            key={draft.revision}
            divisions={draft.draft.divisions}
            clubs={clubs}
            cities={cities}
            createClub={createClub}
            createDivision={
              <NewDivisionForm path={path} revision={draft.revision} refresh={refresh} />
            }
            dirty={dirty}
          />
        </DraftEditorForm>
      </EditorSection>
      <section className="league-panel management-panel">
        <h2>{copy.preview}</h2>
        <button type="button" disabled={busy || dirty} onClick={() => void calculate()}>
          {copy.preview}
        </button>{' '}
        <button
          type="button"
          disabled={!league.canPublish || !preview?.ready || busy || dirty || publishingBlocked}
          onClick={() => void publish()}
        >
          {copy.publish}
        </button>
        <SaveStatus {...calendar} />
        <InlineToast
          label={copy.scheduleError}
          notice={calendarNotice}
          durationMs={5000}
          className="ui-notification-toast"
        />
        {!league.canPublish && <p>{league.archived ? copy.archived : copy.needsFinish}</p>}
        {preview && <CalendarPreview value={preview} />}
      </section>
    </>
  );
}

function CalendarFields({
  draft,
  partners,
  partnerError,
  retryPartners,
}: {
  draft: SeasonDraft;
  partners?: readonly ManagedLeague[];
  partnerError?: string;
  retryPartners: () => void;
}) {
  const [mode, setMode] = useState(draft.mode);
  const [partner, setPartner] = useState(draft.partner);
  const [dates, setDates] = useState({
    'real-time': draft.mode === 'real-time' ? draft.openingDate : '',
    monthly: draft.mode === 'monthly' ? draft.openingDate : '',
  });
  const missingPartner = partner && !partners?.some(({ id }) => id === partner);
  return (
    <>
      <label>
        {copy.seed}
        <input
          type="number"
          name="seed"
          min={0}
          max={4294967295}
          defaultValue={draft.seed}
          required
        />
      </label>
      <label>
        {copy.seasonLength}
        <select name="preset" defaultValue={draft.preset}>
          <option value="full">{copy.full}</option>
          <option value="short">{copy.short}</option>
        </select>
      </label>
      <label>
        {copy.mode}
        <select
          name="mode"
          value={mode}
          onChange={(event) => setMode(event.target.value as SeasonDraft['mode'])}
        >
          <option value="constant">{copy.constant}</option>
          <option value="real-time">{copy.realTime}</option>
          <option value="monthly">{copy.monthly}</option>
        </select>
      </label>
      {mode !== 'constant' && (
        <label>
          {mode === 'monthly' ? copy.month : copy.openingDate}
          <input
            key={mode}
            name="openingDate"
            type={mode === 'monthly' ? 'month' : 'date'}
            value={dates[mode]}
            onChange={(event) => {
              const value = event.target.value;
              setDates((current) => ({ ...current, [mode]: value }));
            }}
          />
        </label>
      )}
      <label>
        {copy.partner}
        <select name="partner" value={partner} onChange={(event) => setPartner(event.target.value)}>
          <option value="">{copy.standalone}</option>
          {missingPartner && (
            <option value={partner}>
              {partners || partnerError ? copy.unavailablePartner : copy.loading}
            </option>
          )}
          {partners?.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {partnerError && (
        <div className="management-wide">
          <ReadStatus error={partnerError} retry={retryPartners} />
        </div>
      )}
    </>
  );
}

function DivisionFields({
  divisions,
  clubs,
  cities,
  createClub,
  createDivision,
  dirty,
}: {
  divisions: SeasonDraft['divisions'];
  clubs: readonly ManagedTeam[];
  cities: readonly WorldCity[];
  createClub?: ReactNode;
  createDivision: ReactNode;
  dirty: boolean;
}) {
  const [names, setNames] = useState(() =>
    Object.fromEntries(divisions.map(({ id, name }) => [id, name])),
  );
  const edited = divisions.map((division) => ({
    ...division,
    name: names[division.id].trim() || division.name,
  }));
  return (
    <>
      <fieldset className="management-fields">
        <legend>{copy.divisions}</legend>
        {divisions.map(({ id }, index) => (
          <div className="editor-row" key={id}>
            <input type="hidden" name={id} value={names[id]} />
            <span>{names[id]}</span>
            <EditorDrillIn id={`division-${id}`} title={copy.divisionNumber(index + 1)}>
              <fieldset className="management-fields">
                <legend>{editorCopy.division}</legend>
                <label>
                  {copy.name}
                  <input
                    value={names[id]}
                    maxLength={120}
                    required
                    onChange={(event) =>
                      setNames((current) => ({ ...current, [id]: event.target.value }))
                    }
                  />
                </label>
              </fieldset>
            </EditorDrillIn>
          </div>
        ))}
        <div className="management-wide">
          <EditorDrillIn
            id="create-division"
            requiresClean
            title={copy.addDivision}
            label={copy.addDivision}
            disabled={dirty || divisions.length >= 4}
          >
            {createDivision}
          </EditorDrillIn>
        </div>
      </fieldset>
      <fieldset className="management-fields">
        <legend>{copy.clubs}</legend>
        {createClub && (
          <div className="management-inline">
            <EditorDrillIn
              id="create-club"
              requiresClean
              title={copy.createClub}
              label={copy.createClub}
              disabled={dirty}
            >
              {createClub}
            </EditorDrillIn>
            {dirty && <span className="management-subtext">{copy.saveDraftBeforeAddingClub}</span>}
          </div>
        )}
        {clubs.length === 0 && <p className="management-subtext">{copy.noLeagueClubs}</p>}
        {clubs.map((club) => (
          <ClubAssignment key={club.id} club={club} divisions={edited} cities={cities} />
        ))}
      </fieldset>
    </>
  );
}

function Rule({ name, label, value }: { name: string; label: string; value: boolean }) {
  return (
    <label>
      {label}
      <select name={name} defaultValue={String(value)}>
        <option value="true">{copy.yes}</option>
        <option value="false">{copy.no}</option>
      </select>
    </label>
  );
}

function ClubAssignment({
  club,
  divisions,
  cities,
}: {
  club: ManagedTeam;
  divisions: SeasonDraft['divisions'];
  cities: readonly WorldCity[];
}) {
  const division = divisions.find(({ teams }) => teams.some(({ id }) => id === club.id));
  const assignment = division?.teams.find(({ id }) => id === club.id);
  const [divisionId, setDivisionId] = useState(division?.id ?? '');
  return (
    <fieldset className="management-club-assignment">
      <legend>
        <Link to={`/manage/teams/${club.id}`}>{club.name}</Link>
      </legend>
      <label>
        {copy.division}{' '}
        <select
          name={`division:${club.id}`}
          value={divisionId}
          onChange={(event) => setDivisionId(event.target.value)}
        >
          <option value="">{copy.noDivision}</option>
          {divisions.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        {copy.city}{' '}
        <select
          name={`city:${club.id}`}
          disabled={!divisionId}
          defaultValue={assignment?.cityId ?? club.cityId}
        >
          <CityOptions
            cities={cities}
            classification={club.classification}
            currentCity={assignment?.cityId ?? club.cityId}
          />
        </select>
      </label>
      {!!club.managerOptions?.length && (
        <label>
          {copy.manager}{' '}
          <select
            name={`manager:${club.id}`}
            disabled={!divisionId}
            defaultValue={assignment?.managerId ?? ''}
          >
            <option value="">{copy.incumbentManager}</option>
            {club.managerOptions.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
    </fieldset>
  );
}

function draftFromForm(
  draft: SeasonDraft,
  clubs: readonly ManagedTeam[],
  fields: FormData,
): SeasonDraft {
  return {
    ...draft,
    seed: Number(fields.get('seed')),
    mode: fields.get('mode') as SeasonDraft['mode'],
    preset: fields.get('preset') as SeasonDraft['preset'],
    openingDate: String(fields.get('openingDate') ?? ''),
    partner: String(fields.get('partner')),
    divisions: draft.divisions.map(({ id }) => ({
      id,
      name: String(fields.get(id)),
      teams: clubs
        .filter((club) => fields.get(`division:${club.id}`) === id)
        .map((club) => ({
          id: club.id,
          cityId: String(fields.get(`city:${club.id}`)),
          managerId: String(fields.get(`manager:${club.id}`) ?? '') || undefined,
        })),
    })),
    rules: {
      regulationInnings: 9,
      designatedHitter: fields.get('designatedHitter') === 'true',
      regularSeasonAutomaticRunner: fields.get('regularSeasonAutomaticRunner') === 'true',
      postseasonAutomaticRunner: fields.get('postseasonAutomaticRunner') === 'true',
      emergencyPitchingMargin: Number(fields.get('emergencyPitchingMargin')),
    },
  };
}

function CalendarPreview({ value }: { value: Preview }) {
  return (
    <>
      <p>
        {copy.calendarTotal(value.games, value.slates)}
        {value.partner && ` · ${value.partner}`}
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {[copy.slate, copy.away, copy.home, copy.firstPitch].map((title) => (
                <th key={title} scope="col">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {value.preview.map(({ slate, away, home, scheduledAt, timeZone }, index) => (
              <tr key={index}>
                <td>{slate}</td>
                <td>{away}</td>
                <td>{home}</td>
                <td>
                  {scheduledAt === null
                    ? copy.constant
                    : new Date(scheduledAt).toLocaleString(undefined, {
                        timeZone,
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      }) + ` · ${timeZone}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function DraftEditorForm({
  save,
  ...props
}: Omit<Parameters<typeof FormPanel>[0], 'submit'> & {
  save: (fields: FormData) => Promise<boolean>;
}) {
  const editor = useEditorNavigation();
  return (
    <FormPanel
      {...props}
      submit={(fields) => {
        void save(fields).then((saved) => {
          if (saved) editor?.saved();
        });
      }}
    />
  );
}

function NewDivisionForm({
  path,
  revision,
  refresh,
}: {
  path: string;
  revision: number;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  async function save(fields: FormData) {
    const result = await form.write(`${path}/divisions`, 'POST', {
      revision,
      name: fields.get('name'),
    });
    if (result.ok) {
      refresh();
      editor?.finish();
    }
  }
  return (
    <FormPanel
      title={copy.addDivision}
      action={copy.addDivision}
      submit={(fields) => void save(fields)}
      pending={form.pending}
      status={<SaveStatus {...form} />}
    >
      <label>
        {copy.name}
        <input name="name" maxLength={120} required />
      </label>
    </FormPanel>
  );
}
