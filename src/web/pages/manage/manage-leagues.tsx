import { LogoField } from '#components/management/artwork/logo-field';
import { artworkCopy } from '#copy/en/artwork';
import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ClubFields } from '#components/management/club-fields';
import {
  EditPrompt,
  FormPanel,
  ManagementPage,
  ReadStatus,
  SaveStatus,
} from '#components/management/forms';
import { SeasonDraftForm } from '#components/management/season-draft';
import { SelectField } from '#components/ui/controls';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead, useManagementWrite, useUnsavedEdits } from '#hooks/use-management';
import type { ManagedLeague, ManagedTeam, SeasonDraft, WorldCity } from '#models/management';
import { generationLocales } from '#models/generation-locales';

const listPath = '/api/manage/leagues';

const cityDefaults = { empty: '0', continental: '10', coastal: '12' };
type LeagueTemplate = keyof typeof cityDefaults;

export function ManageLeaguesPage() {
  const read = useManagementRead<ManagedLeague[]>(listPath, true);
  const changes = useUnsavedEdits();
  const [created, setCreated] = useState<ManagedLeague>();
  return (
    <ManagementPage title={copy.leagues}>
      <EditPrompt blocker={changes.blocker} />
      <section className="league-panel management-panel">
        <h2>{copy.existingLeagues}</h2>
        {read.data && (
          <ul className="management-list">
            {read.data.map(({ name, id, archived, season }) => (
              <li key={id}>
                <Link to={`/manage/leagues/${id}`}>{name}</Link>
                <span className="management-subtext">
                  {archived ? copy.archived : season ? `${copy.season} ${season}` : copy.draft}
                </span>
              </li>
            ))}
          </ul>
        )}
        {(!read.data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
        {read.data?.length === 0 && <p className="management-subtext">{copy.noLeagues}</p>}
      </section>
      {created && <p role="status">{copy.leagueCreated(created.name)}</p>}
      <LeagueCreationForm
        key={created?.id}
        changed={(dirty) => changes.mark('new', dirty)}
        onCreated={(league) => {
          changes.mark('new', false);
          setCreated(league);
          read.refresh();
        }}
      />
    </ManagementPage>
  );
}

function LeagueCreationForm({
  changed,
  onCreated,
}: {
  changed: (dirty: boolean) => void;
  onCreated: (league: ManagedLeague) => void;
}) {
  const form = useManagementWrite();
  const submitting = useRef(false);
  const [template, setTemplate] = useState<LeagueTemplate>('empty');
  const [cityCounts, setCityCounts] = useState(cityDefaults);
  async function submit(values: FormData) {
    if (submitting.current) return;
    submitting.current = true;
    try {
      const { division1, division2, seed, ...fields } = Object.fromEntries(values);
      const body = { ...fields, divisionNames: [division1, division2], ...(seed && { seed }) };
      const result = await form.write<ManagedLeague>(listPath, 'POST', body);
      if (result.ok) onCreated(result.result);
    } finally {
      submitting.current = false;
    }
  }
  return (
    <FormPanel
      title={copy.createLeague}
      action={copy.createLeague}
      submit={(fields) => void submit(fields)}
      change={() => changed(true)}
      pending={form.pending}
      status={<SaveStatus {...form} />}
    >
      <label>
        {copy.name}
        <input name="name" maxLength={120} />
      </label>
      <SelectField
        label={copy.template}
        name="template"
        value={template}
        onChange={(event) => setTemplate(event.target.value as LeagueTemplate)}
      >
        <option value="empty">{copy.empty}</option>
        <option value="continental">{copy.continental}</option>
        <option value="coastal">{copy.coastal}</option>
      </SelectField>
      <label>
        {copy.seed}
        <input type="number" name="seed" min="0" max="4294967295" />
      </label>
      <SelectField label={copy.locale} name="locale" defaultValue="en-US">
        {generationLocales.map((locale) => (
          <option key={locale} value={locale}>
            {copy.generationLocales[locale]}
          </option>
        ))}
      </SelectField>
      <fieldset className="management-fields">
        <legend>{copy.divisions}</legend>
        <label>
          {copy.divisionOne}
          <input name="division1" defaultValue="North" maxLength={120} required />
        </label>
        <label>
          {copy.divisionTwo}
          <input name="division2" defaultValue="South" maxLength={120} required />
        </label>
      </fieldset>
      <fieldset className="management-fields">
        <legend>{copy.worldCities}</legend>
        <label>
          {copy.cityCount}
          <input
            type="number"
            name="cityCount"
            min="0"
            max="100"
            value={cityCounts[template]}
            onChange={(event) => {
              const value = event.target.value;
              setCityCounts((counts) => ({ ...counts, [template]: value }));
            }}
            required
          />
        </label>
        <p className="management-subtext">{copy.cityCountHelp}</p>
      </fieldset>
    </FormPanel>
  );
}

type LeagueEditorData = {
  league: ManagedLeague;
  draft: { revision: number; draft: SeasonDraft };
  clubs: ManagedTeam[];
  cities: WorldCity[];
};

export function ManageLeaguePage() {
  const { id } = useParams();
  return <LeagueEditor key={id} id={id!} />;
}

function LeagueEditor({ id }: { id: string }) {
  const read = useManagementRead<LeagueEditorData>(`${listPath}/${id}`, true);
  const changes = useUnsavedEdits();
  const { data } = read;
  const locked = read.refreshing || Boolean(read.error);
  const [published, setPublished] = useState<number>();
  const [addingClub, setAddingClub] = useState(false);

  function closeClubForm() {
    setAddingClub(false);
    changes.mark('club', false);
  }

  return (
    <ManagementPage
      title={data?.league.name ?? copy.leagues}
      trail={[{ href: '/manage/leagues', label: copy.leagues }]}
    >
      <EditPrompt blocker={changes.blocker} />
      {published && <p role="status">{copy.published(published)}</p>}
      {(!data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
      {data && (
        <>
          {data.league.playback && (
            <LeaguePlayback
              key={`playback:${data.league.playback.seasonId}`}
              league={data.league}
              refresh={read.refresh}
            />
          )}
          <LeagueIdentity
            key={`identity:${data.league.revision}`}
            league={data.league}
            refresh={read.refresh}
            locked={locked}
            archiveDisabled={changes.blocked}
            changed={(dirty) => changes.mark('league', dirty)}
          />
          {addingClub && (
            <NewClubForm
              data={data}
              locked={locked}
              changed={(dirty) => changes.mark('club', dirty)}
              onCancel={() => {
                if (!changes.dirty.club || window.confirm(copy.unsaved)) closeClubForm();
              }}
              onCreated={() => {
                closeClubForm();
                read.refresh();
              }}
            />
          )}
          <SeasonDraftForm
            key={`draft:${data.draft.revision}`}
            data={data}
            refresh={read.refresh}
            locked={locked || addingClub}
            publishingBlocked={Boolean(changes.dirty.league)}
            onPublished={setPublished}
            addClub={addingClub ? undefined : () => setAddingClub(true)}
            changed={(dirty) => changes.mark('draft', dirty)}
          />
        </>
      )}
    </ManagementPage>
  );
}

function LeaguePlayback({ league, refresh }: { league: ManagedLeague; refresh: () => void }) {
  const form = useManagementWrite();
  const playback = league.playback!;
  async function toggle() {
    const result = await form.write(`${listPath}/${league.id}/playback`, 'PUT', {
      seasonId: playback.seasonId,
      paused: !playback.paused,
    });
    if (result.ok) refresh();
  }
  return (
    <section className="league-panel management-panel">
      <h2>{copy.leaguePlayback}</h2>
      <p className="management-subtext">
        {playback.paused ? copy.leaguePaused : copy.leagueRunning}
      </p>
      <button type="button" disabled={form.pending} onClick={() => void toggle()}>
        {playback.paused ? copy.resumeLeague : copy.pauseLeague}
      </button>
      <SaveStatus pending={form.pending} error={form.error} />
    </section>
  );
}

function LeagueIdentity({
  league,
  changed,
  refresh,
  locked,
  archiveDisabled,
}: {
  league: ManagedLeague;
  changed: (dirty: boolean) => void;
  refresh: () => void;
  locked: boolean;
  archiveDisabled: boolean;
}) {
  const form = useManagementWrite();
  const navigate = useNavigate();
  const [logoId, setLogoId] = useState(league.logoId);
  const [accent, setAccent] = useState(league.accent);
  const [uploading, setUploading] = useState(false);
  async function submit(data: FormData) {
    const result = await form.write(`${listPath}/${league.id}`, 'PUT', {
      ...Object.fromEntries(data),
      logoId,
      portraitCaps: data.has('portraitCaps'),
      revision: league.revision,
    });
    if (result.ok) {
      changed(false);
      refresh();
    }
  }
  async function remove() {
    if (!window.confirm(copy.confirmRemove)) return;
    const result = await form.write(`${listPath}/${league.id}`, 'DELETE', {
      revision: league.revision,
    });
    if (result.ok) void navigate('/manage/leagues');
  }
  return (
    <FormPanel
      title={copy.leagueSettings}
      note={copy.publishedBranding}
      submit={(data) => void submit(data)}
      pending={form.pending || uploading || locked}
      status={<SaveStatus {...form} />}
      change={() => changed(true)}
    >
      <label>
        {copy.name}
        <input name="name" defaultValue={league.name} required />
      </label>
      <label>
        {copy.accent}
        <select
          name="accent"
          value={accent}
          onChange={(event) => setAccent(event.target.value as ManagedLeague['accent'])}
        >
          <option value="forest">{copy.forest}</option>
          <option value="coast">{copy.coast}</option>
        </select>
      </label>
      <label>
        <span>
          <input type="checkbox" name="portraitCaps" defaultChecked={league.portraitCaps} />{' '}
          {artworkCopy.caps}
        </span>
      </label>
      <LogoField
        kind="league"
        identity={{ logoId, accent }}
        busy={setUploading}
        change={(artwork) => {
          setLogoId(artwork?.id ?? null);
          changed(true);
        }}
      />
      {league.canPublish && (
        <button type="button" disabled={archiveDisabled} onClick={() => void remove()}>
          {league.season ? copy.archiveLeague : copy.deleteLeague}
        </button>
      )}
    </FormPanel>
  );
}

function NewClubForm({
  data,
  changed,
  onCreated,
  onCancel,
  locked,
}: {
  data: LeagueEditorData;
  changed: (dirty: boolean) => void;
  onCreated: () => void;
  onCancel: () => void;
  locked: boolean;
}) {
  const form = useManagementWrite();
  const { league, draft, cities } = data;
  async function submit(values: FormData) {
    const result = await form.write(`${listPath}/${league.id}/teams`, 'POST', {
      ...Object.fromEntries(values),
      revision: draft.revision,
    });
    if (result.ok) onCreated();
  }
  return (
    <FormPanel
      title={copy.createClub}
      action={copy.createClub}
      submit={(values) => void submit(values)}
      change={() => changed(true)}
      pending={form.pending || locked}
      status={<SaveStatus {...form} />}
    >
      <ClubFields
        cities={cities}
        focusName
        division={
          <SelectField label={copy.division} name="divisionId">
            {draft.draft.divisions.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </SelectField>
        }
      />
      <button type="button" onClick={onCancel}>
        {copy.cancelNewClub}
      </button>
    </FormPanel>
  );
}
