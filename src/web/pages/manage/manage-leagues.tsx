import { LeagueUmpireAssignments } from '#components/management/umpire-assignments';
import { LeagueReroll } from '#components/management/editors/league-reroll';
import { LeaguePlaybackEditor } from '#components/management/league-playback-settings';
import { OffseasonControls } from '#components/management/editors/offseason-controls';
import { MarketReports } from '#components/management/editors/market-reports';
import { ScrubEntry } from '#components/league/scrub-entry';
import { LeagueCreationLaunch } from '#components/management/creation/launch';
import { EditorSection } from '#components/management/editors/editor-section';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { IdentityMark } from '#components/portraits/appearance';
import { useFormChanges } from '#hooks/use-form-changes';
import { ClassificationField, MottoField } from '#components/management/classification-fields';
import { EcosystemField } from '#components/management/ecosystem-field';
import { LeagueGovernance } from '#components/management/league-governance';
import { EcosystemIcon } from '#components/league/ecosystem-icon';
import { ClassBadge } from '#components/league/class-badge';
import { LogoField } from '#components/management/artwork/logo-field';
import { artworkCopy } from '#copy/en/artwork';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ClubFields } from '#components/management/club-fields';
import { FormPanel, ManagementPage, ReadStatus, SaveStatus } from '#components/management/forms';
import { SeasonDraftForm } from '#components/management/season-draft';
import { SelectField } from '#components/ui/controls';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import type {
  CompatibleLeagueDraft,
  ManagedLeague,
  ManagedTeam,
  SeasonDraft,
  WorldCity,
} from '#models/management';
import type { WorldPark } from '#models/park';
import { Notify } from '#components/ui/notify';
import { ClosureAction } from '#components/management/closure-action';
import { PublicationActions } from '#components/management/publication/actions';
import { publicationCopy } from '#copy/en/season-publication';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';

const listPath = '/api/manage/leagues';

export function ManageLeaguesPage() {
  const read = useManagementRead<ManagedLeague[]>(listPath, true);
  const changes = useFormChanges();
  const [created, setCreated] = useState<ManagedLeague>();
  const [query] = useSearchParams();
  const compatibleId = query.get('compatible');
  function onCreated(league: ManagedLeague) {
    changes.mark('new', false);
    setCreated(league);
    read.refresh();
  }
  return (
    <ManagementPage title={copy.leagues}>
      <section className="league-panel management-panel">
        <h2>{copy.existingLeagues}</h2>
        {read.data && (
          <ul className="management-list">
            {read.data
              .filter(({ archived }) => !archived)
              .map(({ name, id, archived, season, classification, motto, ecosystem }) => (
                <li key={id}>
                  <Link to={`/manage/leagues/${id}`}>{name}</Link>{' '}
                  {!archived && !season && <span className="league-draft-badge">{copy.draft}</span>}
                  <EcosystemIcon ecosystem={ecosystem} />{' '}
                  <ClassBadge classification={classification} />
                  {motto && <p className="entity-motto">{motto}</p>}
                  {(archived || season) && (
                    <span className="management-subtext">
                      {archived ? copy.archived : `${copy.season} ${season}`}
                    </span>
                  )}
                </li>
              ))}
            <ScrubEntry management />
          </ul>
        )}
        {!!read.data?.some(({ archived }) => archived) && (
          <AccordionGroup>
            <AccordionSection title={copy.pastLeagues}>
              <ul className="management-list">
                {read.data
                  .filter(({ archived }) => archived)
                  .map(({ id, name }) => (
                    <li key={id}>
                      <Link to={`/manage/leagues/${id}`}>{name}</Link>
                    </li>
                  ))}
              </ul>
            </AccordionSection>
          </AccordionGroup>
        )}
        {(!read.data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
      </section>
      <Notify message={created ? copy.leagueCreated(created.name) : undefined} />
      <LeagueCreationLaunch onCreated={onCreated} partnerId={compatibleId} />
    </ManagementPage>
  );
}

type LeagueEditorData = {
  reroll: { id: string; state: string } | null;
  league: ManagedLeague;
  draft: { revision: number; draft: SeasonDraft };
  clubs: ManagedTeam[];
  cities: WorldCity[];
  parks: WorldPark[];
  compatible: CompatibleLeagueDraft | null;
};

export function ManageLeaguePage() {
  const { id } = useParams();
  return <LeagueEditor key={id} id={id!} />;
}

function LeagueEditor({ id }: { id: string }) {
  const navigate = useNavigate();
  const read = useManagementRead<LeagueEditorData>(`${listPath}/${id}`, true);
  const changes = useFormChanges();
  const { data } = read;
  const locked = read.refreshing || Boolean(read.error);
  const [published, setPublished] = useState<number>();

  return (
    <ManagementPage
      title={data?.league.name ?? copy.leagues}
      trail={[{ href: '/manage/leagues', label: copy.leagues }]}
    >
      <Notify message={published ? copy.published(published) : undefined} />
      {(!data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
      {data && (
        <>
          <p>
            <button
              type="button"
              disabled={locked || changes.blocked || !data.compatible}
              onClick={() => void navigate(`/manage/leagues?compatible=${encodeURIComponent(id)}`)}
            >
              {copy.newCompatibleLeague}
            </button>
          </p>
          <section className="league-panel management-panel management-general">
            <h2>{copy.general}</h2>
            {(data.league.playback || !data.league.archived) && (
              <LeaguePlayback
                key={`playback:${data.league.playback?.seasonId ?? 'draft'}`}
                league={data.league}
                constant={constantPlayback(data)}
                refresh={read.refresh}
              />
            )}
            {!data.league.archived && (
              <div className="management-subsection">
                <h3>{publicationCopy.scheduling}</h3>
                <div className="management-actions">
                  <PublicationActions
                    leagueId={id}
                    revision={data.draft.revision}
                    disabled={locked || changes.blocked}
                    refresh={read.refresh}
                    onPublished={setPublished}
                  />
                </div>
              </div>
            )}
            <LeagueReroll
              id={id}
              revision={data.league.revision}
              locked={locked}
              dirty={changes.blocked}
              archived={Boolean(data.league.archived)}
              refresh={read.refresh}
              actions={
                data.league.season && !data.league.archived ? (
                  <ClosureAction
                    target="league"
                    id={id}
                    revision={data.league.revision}
                    closure={data.league.closure}
                    refresh={read.refresh}
                  />
                ) : undefined
              }
            />
          </section>
          <EditorSection
            title={copy.leagueSettings}
            disabled={locked}
            onClose={() => changes.mark('league', false)}
            summary={
              <>
                <p className="portrait-identity">
                  <IdentityMark kind="league" identity={data.league} />
                  {data.league.name} <EcosystemIcon ecosystem={data.league.ecosystem} />{' '}
                  <ClassBadge classification={data.league.classification} />
                </p>
                {data.league.motto && <p className="entity-motto">{data.league.motto}</p>}
              </>
            }
          >
            <LeagueIdentity
              league={data.league}
              refresh={read.refresh}
              locked={locked}
              archiveDisabled={changes.blocked}
              changed={(dirty) => changes.mark('league', dirty)}
            />
          </EditorSection>
          <LeagueGovernance leagueId={id} />
          <LeagueUmpireAssignments leagueId={id} archived={Boolean(data.league.archived)} />
          {!data.league.archived && <OffseasonControls leagueId={id} refresh={read.refresh} />}
          <MarketReports leagueId={id} />
          <SeasonDraftForm
            key={`draft:${data.draft.revision}`}
            data={data}
            refresh={read.refresh}
            locked={locked}
            createClub={
              <NewClubForm
                data={data}
                locked={locked}
                changed={(dirty) => changes.mark('club', dirty)}
                onCancel={() => {}}
                onCreated={read.refresh}
              />
            }
            changed={(dirty) => changes.mark('draft', dirty)}
          />
        </>
      )}
    </ManagementPage>
  );
}

function constantPlayback(data: LeagueEditorData) {
  return (data.league.seasonMode ?? data.draft.draft.mode) === 'constant';
}

function LeaguePlayback({
  league,
  constant,
  refresh,
}: {
  league: ManagedLeague;
  constant: boolean;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const playback = league.playback;
  async function toggle() {
    if (!playback) return;
    const result = await form.write(`${listPath}/${league.id}/playback`, 'PUT', {
      seasonId: playback.seasonId,
      paused: !playback.paused,
    });
    if (result.ok) refresh();
  }
  return (
    <div className="management-subsection">
      <LeaguePlaybackEditor
        leagueId={league.id}
        constant={constant}
        editable={!league.archived}
        controls={
          <div className="management-actions">
            {playback && (
              <>
                <p className="management-subtext">
                  {playback.paused ? copy.leaguePaused : copy.leagueRunning}
                </p>
                <button type="button" disabled={form.pending} onClick={() => void toggle()}>
                  {playback.paused ? copy.resumeLeague : copy.pauseLeague}
                </button>
              </>
            )}
            <SaveStatus pending={form.pending} error={form.error} />
          </div>
        }
      />
    </div>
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
  const editor = useEditorNavigation();
  const navigate = useNavigate();
  const [logoId, setLogoId] = useState(league.logoId);
  const [accent, setAccent] = useState(league.accent);
  const [color, setColor] = useState(league.color);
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
      editor?.saved();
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
      secondaryAction={
        !league.season &&
        league.canPublish && (
          <button type="button" disabled={archiveDisabled} onClick={() => void remove()}>
            {copy.deleteLeague}
          </button>
        )
      }
      change={() => changed(true)}
    >
      <label>
        {copy.name}
        <input name="name" defaultValue={league.name} required />
      </label>
      <ClassBadge classification={league.classification} />
      {league.motto && <p className="entity-motto">{league.motto}</p>}
      <ClassificationField value={league.classification} locked={league.classLocked} />
      <EcosystemField value={league.ecosystem} />
      <MottoField value={league.motto} />
      <label>
        {copy.leagueColor}
        <input
          type="color"
          name="color"
          value={color}
          onChange={(event) => setColor(event.target.value)}
        />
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
        identity={{ logoId, accent, color }}
        busy={setUploading}
        change={(artwork) => {
          setLogoId(artwork?.id ?? null);
          changed(true);
          editor?.mark(true);
        }}
      />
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
  const editor = useEditorNavigation();
  const { league, draft, cities, parks } = data;
  async function submit(values: FormData) {
    const result = await form.write(`${listPath}/${league.id}/teams`, 'POST', {
      ...Object.fromEntries(values),
      revision: draft.revision,
    });
    if (result.ok) {
      onCreated();
      editor?.finish();
    }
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
        parks={parks}
        classification={league.classification}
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
      <button
        type="button"
        onClick={() => {
          onCancel();
          editor?.back();
        }}
      >
        {copy.cancelNewClub}
      </button>
    </FormPanel>
  );
}
