import { useState } from 'react';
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
  addClub,
}: {
  data: SeasonFormData;
  changed: (dirty: boolean) => void;
  refresh: () => void;
  onPublished: (season: number) => void;
  locked: boolean;
  publishingBlocked: boolean;
  addClub?: () => void;
}) {
  const { league, draft, clubs, cities } = data;
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const form = useManagementWrite();
  const calendar = useManagementWrite();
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
    }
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
      <FormPanel
        title={copy.seasonDraft}
        note={copy.nextSeason}
        pending={busy}
        submit={(fields) => void save(fields)}
        change={() => {
          setDirty(true);
          setPreview(undefined);
          changed(true);
        }}
        status={<SaveStatus {...form} />}
      >
        <CalendarFields
          draft={draft.draft}
          partners={leagues.data?.filter(({ id, archived }) => id !== league.id && !archived)}
          partnerError={leagues.error}
          retryPartners={leagues.refresh}
        />
        <Rule name="designatedHitter" label={copy.dh} value={draft.draft.rules.designatedHitter} />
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
        <DivisionFields
          divisions={draft.draft.divisions}
          clubs={clubs}
          cities={cities}
          addClub={addClub}
          dirty={dirty}
        />
      </FormPanel>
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
      <p className="management-wide">{copy.partnerHint}</p>
    </>
  );
}

function DivisionFields({
  divisions,
  clubs,
  cities,
  addClub,
  dirty,
}: {
  divisions: SeasonDraft['divisions'];
  clubs: readonly ManagedTeam[];
  cities: readonly WorldCity[];
  addClub?: () => void;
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
          <label key={id}>
            {index === 0 ? copy.divisionOne : copy.divisionTwo}
            <input
              name={id}
              value={names[id]}
              maxLength={120}
              required
              onChange={(event) => {
                const value = event.target.value;
                setNames((current) => ({ ...current, [id]: value }));
              }}
            />
          </label>
        ))}
      </fieldset>
      <fieldset className="management-fields">
        <legend>{copy.clubs}</legend>
        {addClub && (
          <div className="management-inline">
            <button type="button" disabled={dirty} onClick={addClub}>
              {copy.createClub}
            </button>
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
          defaultValue={division?.teams.find(({ id }) => id === club.id)?.cityId ?? club.cityId}
        >
          <CityOptions cities={cities} />
        </select>
      </label>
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
        .map((club) => ({ id: club.id, cityId: String(fields.get(`city:${club.id}`)) })),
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
