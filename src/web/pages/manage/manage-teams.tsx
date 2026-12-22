import { TeamArsenalSetup } from '#components/management/player/team-arsenal-setup';
import { ClubFinancialOutlook } from '#components/management/financial-outlook';
import { isLetterLogo } from '#helpers/letter-logo';
import { useDebouncedValue } from '#hooks/use-debounced-value';
import { TeamManagerSection } from '#components/management/managers/team-manager-section';
import { EditorSection } from '#components/management/editors/editor-section';
import { EditorDrillIn, useEditorNavigation } from '#components/management/editors/editor-dialog';
import { useFormChanges } from '#hooks/use-form-changes';
import { PlayerEditorScreen } from '#components/management/player/player-editor';
import {
  TeamAbilitiesSetup,
  TeamPlayerSetup,
} from '#components/management/player/team-player-setup';
import { editorCopy } from '#copy/en/editors';
import { IdentityMark } from '#components/portraits/appearance';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { EcosystemIcon } from '#components/league/ecosystem-icon';
import { ClassBadge } from '#components/league/class-badge';
import { LogoField, suggestedClubColors } from '#components/management/artwork/logo-field';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ClubFields } from '#components/management/club-fields';
import { UniformFields } from '#components/management/artwork/uniform-fields';
import { FormPanel, ManagementPage, ReadStatus, SaveStatus } from '#components/management/forms';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import type { ManagedPlayer, ManagedTeam, WorldCity } from '#models/management';
import type { WorldPark } from '#models/park';
import type { DirectoryLeague } from '#models/league/team-directory';
import { FarmAssignments } from '#components/management/farms/farm-assignments';
import { FrontOfficePolicySection } from '#components/management/front-office-policy';
import { ClubBudgetSection } from '#components/management/club-budget';
import { CommissionerContractSection } from '#components/management/commissioner-contracts';
import { ClosureAction } from '#components/management/closure-action';
import { useTeamQuirksAction } from '#components/management/player/team-quirks-action';
import {
  PlayerQuirkBadges,
  TeamListIndicators,
  useManagedTeamIndicators,
} from '#components/management/list-indicators';
import { TeamModifierList } from '#components/league/teams/team-modifier-badges';
import { RosterModifiers, RosterModifierBadge } from '#components/league/teams/roster-modifiers';
import type { PlayerQuirk } from '#models/differentiation';

type TeamEditorData = {
  team: ManagedTeam;
  published: boolean;
  players: ManagedPlayer[];
  draftRevision: number;
  draftManager?: string;
  currentManager?: { id: string; name: string };
  draftCity?: string;
  draftDivision?: string;
  draftDivisions: { id: string; name: string }[];
  cities: WorldCity[];
  parks: WorldPark[];
};

export function ManageTeamsPage() {
  const read = useManagementRead<DirectoryLeague[]>('/api/teams');
  const past = useManagementRead<Array<{ id: string; name: string }>>(
    '/api/manage/closures/past-teams',
  );
  const ids =
    read.data?.flatMap((league) =>
      league.divisions.flatMap((division) => division.teams.map(({ id }) => id)),
    ) ?? [];
  const indicators = useManagedTeamIndicators();
  return (
    <ManagementPage title={copy.teams}>
      <TeamModifierList ids={ids}>
        {(!read.data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
        {read.data?.length === 0 && <p>{copy.noTeams}</p>}
        {read.data?.map((league) => (
          <section key={league.id} className="league-panel management-panel">
            <div className="manage-league-heading">
              <h2>{league.name}</h2>
              <EcosystemIcon ecosystem={league.ecosystem} />
              <ClassBadge classification={league.classification} />
            </div>
            <ul className="management-list">
              {league.divisions
                .flatMap((division) => division.teams)
                .filter((team) => !past.data?.some(({ id }) => id === team.id))
                .map((team) => (
                  <li key={team.id} className="management-entity-row">
                    <Link
                      className="portrait-identity"
                      to={`/manage/teams/${encodeURIComponent(team.id)}`}
                    >
                      <IdentityMark kind="club" identity={team} />
                      {team.name}
                    </Link>
                    <TeamListIndicators id={team.id} data={indicators[team.id]} />
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </TeamModifierList>
      {!!past.data?.length && (
        <AccordionGroup>
          <AccordionSection title={copy.pastTeams}>
            <ul className="management-list">
              {past.data.map((team) => (
                <li key={team.id}>
                  <Link to={`/manage/teams/${team.id}`}>{team.name}</Link>
                </li>
              ))}
            </ul>
          </AccordionSection>
        </AccordionGroup>
      )}
    </ManagementPage>
  );
}

export function ManageTeamPage() {
  const { id } = useParams();
  const read = useManagementRead<TeamEditorData>(`/api/manage/teams/${id}`, true);
  const changes = useFormChanges();
  const [financeRevision, setFinanceRevision] = useState(0);
  const refreshFinance = () => setFinanceRevision((n) => n + 1);
  const data = read.data;
  const quirks = useTeamQuirksAction(id ?? '', data?.team.revision ?? 0, read.refresh);
  const trail = [{ href: '/manage/teams', label: copy.teams }];
  return (
    <ManagementPage title={data?.team.name ?? copy.clubs} trail={trail}>
      {data && read.error && <ReadStatus error={read.error} retry={read.refresh} />}
      {data ? (
        <>
          <section className="league-panel management-panel">
            <h2>{copy.general}</h2>
            {quirks.notice}
            <div className="management-actions">
              <button
                type="button"
                disabled={quirks.action.disabled}
                onClick={quirks.action.onSelect}
              >
                {copy.rerollTeamQuirks}
              </button>
            </div>
            <FrontOfficePolicySection teamId={data.team.id} />
            {data.published && !data.team.closed && (
              <div className="management-actions">
                <ClosureAction
                  target="team"
                  id={data.team.id}
                  revision={data.team.revision}
                  closure={data.team.closure}
                  refresh={read.refresh}
                />
              </div>
            )}
            {data.team.closed && <p>{copy.archived}</p>}
          </section>
          <EditorSection
            notice={read.error && <ReadStatus error={read.error} retry={read.refresh} />}
            title={copy.clubSettings}
            disabled={read.refreshing || Boolean(read.error)}
            onClose={() => changes.mark('club', false)}
            summary={
              <>
                <p className="portrait-identity">
                  <IdentityMark kind="club" identity={data.team} />
                  {data.team.name} <ClassBadge classification={data.team.classification} />
                </p>
                {data.team.motto && <p className="entity-motto">{data.team.motto}</p>}
                <dl>
                  <div>
                    <dt>{copy.park}</dt>
                    <dd>{data.team.park}</dd>
                  </div>
                  <div>
                    <dt>{copy.city}</dt>
                    <dd>
                      {
                        data.cities.find((city) => city.id === (data.draftCity ?? data.team.cityId))
                          ?.name
                      }
                    </dd>
                  </div>
                </dl>
              </>
            }
          >
            <TeamIdentity
              data={data}
              refresh={read.refresh}
              changed={(dirty) => changes.mark('club', dirty)}
            />
          </EditorSection>
          <EditorSection
            notice={read.error && <ReadStatus error={read.error} retry={read.refresh} />}
            title={copy.roster}
            disabled={read.refreshing || Boolean(read.error)}
            onClose={() => {
              changes.mark('roster', false);
              read.refresh();
            }}
            summary={
              <dl>
                <div>
                  <dt>{copy.battingOrder}</dt>
                  <dd>
                    {data.players
                      .filter(
                        (player) => !player.retired && player.role === 'batter' && player.slot <= 9,
                      )
                      .map((player) => String(player.profile.name))
                      .join(', ')}
                  </dd>
                </div>
                <div>
                  <dt>{copy.rotation}</dt>
                  <dd>
                    {data.players
                      .filter(
                        (player) =>
                          !player.retired && player.role === 'pitcher' && player.slot <= 5,
                      )
                      .map((player) => String(player.profile.name))
                      .join(', ')}
                  </dd>
                </div>
              </dl>
            }
          >
            <RosterForm
              data={data}
              currentManager={data.currentManager}
              refresh={read.refresh}
              changed={(dirty) => changes.mark('roster', dirty)}
            />
          </EditorSection>
          <TeamManagerSection
            team={data.team}
            draftRevision={data.draftRevision}
            draftManager={data.draftManager}
            currentManager={data.currentManager}
            draftCity={data.draftCity}
            draftDivision={data.draftDivision}
            disabled={read.refreshing || Boolean(read.error)}
            refresh={read.refresh}
          />
          <div id="club-budget">
            <ClubBudgetSection teamId={data.team.id} onChanged={refreshFinance} />
          </div>
          <ClubFinancialOutlook key={`${data.team.id}/${financeRevision}`} teamId={data.team.id} />
          <div id="contract-actions">
            <CommissionerContractSection teamId={data.team.id} onChanged={refreshFinance} />
          </div>
          <FarmAssignments teamId={data.team.id} />
          <section className="league-panel management-panel">
            <h2>{copy.players}</h2>
            <div className="management-wide management-inline">
              <EditorSection
                inline
                title={copy.pitchArsenals}
                action={copy.pitchArsenals}
                disabled={read.refreshing || Boolean(read.error)}
              >
                <TeamArsenalSetup team={data.team} players={data.players} refresh={read.refresh} />
              </EditorSection>
            </div>
            <RosterModifiers ids={data.players.map(({ id }) => id)}>
              <ul className="management-list">
                {data.players.map((player) => (
                  <li key={player.id} className="management-entity-row">
                    <Link to={`/manage/teams/${data.team.id}/players/${player.id}`}>
                      {String(player.profile.name)}
                    </Link>{' '}
                    <span className="management-subtext">
                      {player.retired ? copy.retired : String(player.profile.position ?? 'P')}
                    </span>
                    <PlayerQuirkBadges
                      quirks={player.profile.quirks as PlayerQuirk[] | undefined}
                    />
                    <span className="management-row-indicators">
                      <RosterModifierBadge id={player.id} />
                    </span>
                  </li>
                ))}
              </ul>
            </RosterModifiers>
          </section>
        </>
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}

function TeamIdentity(props: {
  data: TeamEditorData;
  changed: (dirty: boolean) => void;
  refresh: () => void;
}) {
  const [draft, setDraft] = useState<{ team: number; draft: number }>();
  const revision = draft ?? { team: props.data.team.revision, draft: props.data.draftRevision };
  return (
    <TeamIdentityDraft
      key={`${revision.team}:${revision.draft}`}
      {...props}
      changed={(dirty) => {
        setDraft(dirty ? revision : undefined);
        props.changed(dirty);
      }}
    />
  );
}

function TeamIdentityDraft({
  data,
  changed,
  refresh,
}: {
  data: TeamEditorData;
  changed: (dirty: boolean) => void;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  const navigate = useNavigate();
  const { team, draftRevision, draftCity, draftDivision, draftDivisions, cities, parks } = data;
  const [baseRevision] = useState({ team: team.revision, draft: draftRevision });
  const [logoId, setLogoId] = useState(team.logoId);
  const [name, setName] = useState(team.name);
  const debouncedName = useDebouncedValue(name);
  const [uploading, setUploading] = useState(false);
  const [colors, setColors] = useState({
    primaryColor: team.primaryColor,
    secondaryColor: team.secondaryColor,
  });
  function markDirty() {
    changed(true);
  }
  async function submit(fields: FormData) {
    const result = await form.write(`/api/manage/teams/${team.id}`, 'PUT', {
      ...Object.fromEntries(fields),
      logoId,
      draftRevision: baseRevision.draft,
      revision: baseRevision.team,
    });
    if (result.ok) {
      changed(false);
      refresh();
      editor?.saved();
    }
  }
  async function archive() {
    if (!window.confirm(copy.confirmRemove)) return;
    const result = await form.write(`/api/manage/teams/${team.id}`, 'DELETE', {
      revision: draftRevision,
    });
    if (result.ok) void navigate(`/manage/leagues/${team.leagueId}`);
  }
  return (
    <FormPanel
      key={`${baseRevision.team}:${baseRevision.draft}`}
      title={copy.clubSettings}
      note={`${copy.publishedBranding} ${copy.nextSeason}`}
      change={markDirty}
      submit={(fields) => void submit(fields)}
      pending={form.pending || uploading}
      status={<SaveStatus {...form} />}
      secondaryAction={
        !team.closed &&
        !data.published && (
          <button type="button" disabled={form.pending || uploading} onClick={() => void archive()}>
            {copy.archiveClub}
          </button>
        )
      }
    >
      <ClassBadge classification={team.classification} />
      {team.motto && <p className="entity-motto">{team.motto}</p>}
      <ClubFields
        club={team}
        onNameChange={setName}
        cities={cities}
        parks={parks}
        city={draftCity}
        colors={colors}
        changeColors={setColors}
        division={
          draftDivision && (
            <label>
              {copy.division}
              <select name="divisionId" defaultValue={draftDivision}>
                {draftDivisions.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )
        }
      />
      <AccordionGroup>
        <AccordionSection title={editorCopy.artwork}>
          <UniformFields uniform={team} colors={colors} />
          <LogoField
            kind="club"
            identity={{
              logoId: isLetterLogo(logoId) ? null : logoId,
              ...colors,
              letterName:
                team.defaultLetterLogos && (!logoId || isLetterLogo(logoId))
                  ? debouncedName
                  : undefined,
            }}
            busy={setUploading}
            change={(artwork) => {
              setLogoId(artwork?.id ?? null);
              if (artwork) setColors(suggestedClubColors(artwork.colors));
              markDirty();
              editor?.mark(true);
            }}
          />
        </AccordionSection>
      </AccordionGroup>
    </FormPanel>
  );
}

function RosterForm({
  data,
  currentManager,
  changed,
  refresh,
}: {
  data: TeamEditorData;
  currentManager?: { id: string; name: string };
  changed: (dirty: boolean) => void;
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  const [revision, setRevision] = useState(data.team.revision);
  const [dirty, setDirty] = useState(false);
  // Advance for our confirmed child write only. Unrelated edits must still conflict.
  const playerSaved = () => setRevision((current) => current + 1);
  const batters = data.players.filter(({ role, retired }) => role === 'batter' && !retired);
  const pitchers = data.players.filter(({ role, retired }) => role === 'pitcher' && !retired);
  async function submit(fields: FormData) {
    const slots = (prefix: string, length: number) =>
      Array.from({ length }, (_, index) => fields.get(`${prefix}${index}`));
    const result = await form.write(`/api/manage/teams/${data.team.id}/roster`, 'PUT', {
      revision: dirty ? revision : data.team.revision,
      lineup: slots('b', 9),
      rotation: slots('p', 5),
    });
    if (result.ok) {
      setDirty(false);
      changed(false);
      refresh();
      editor?.saved();
    }
  }
  async function resetManagerPlan() {
    if (!window.confirm(copy.resetManagerPlanConfirm)) return;
    const result = await form.write(
      `/api/manage/teams/${data.team.id}/manager-plan/reset`,
      'POST',
      {},
    );
    if (result.ok) {
      setDirty(false);
      changed(false);
      refresh();
      editor?.saved();
    }
  }
  return (
    <FormPanel
      title={copy.roster}
      note={copy.rosterTiming}
      submit={(fields) => void submit(fields)}
      change={() => {
        if (!dirty) setRevision(data.team.revision);
        setDirty(true);
        changed(true);
      }}
      pending={form.pending}
      status={<SaveStatus {...form} />}
      secondaryAction={
        currentManager && (
          <button
            type="button"
            disabled={form.pending || dirty}
            onClick={() => void resetManagerPlan()}
          >
            {copy.resetManagerPlan}
          </button>
        )
      }
    >
      {data.team.setupOpen ? (
        <div className="management-wide management-inline">
          <EditorDrillIn
            id="create-player"
            title={editorCopy.createPlayer}
            label={editorCopy.createPlayer}
            requiresClean
          >
            <TeamPlayerSetup team={data.team} mode="create" refresh={refresh} />
          </EditorDrillIn>
          <EditorDrillIn
            id="select-player"
            title={editorCopy.selectPlayer}
            label={editorCopy.selectPlayer}
            requiresClean
          >
            <TeamPlayerSetup team={data.team} mode="select" refresh={refresh} />
          </EditorDrillIn>
          <EditorDrillIn
            id="reroll-team-abilities"
            title={copy.rerollTeamAbilities}
            label={copy.rerollAbilities}
            requiresClean
          >
            <TeamAbilitiesSetup team={data.team} refresh={refresh} />
          </EditorDrillIn>
        </div>
      ) : (
        <p>{editorCopy.setupClosed}</p>
      )}
      <RosterModifiers ids={data.players.map(({ id }) => id)}>
        <AccordionGroup defaultOpen={[copy.battingOrder]}>
          <AccordionSection title={copy.battingOrder}>
            <RosterSlots
              teamId={data.team.id}
              playerSaved={playerSaved}
              title={copy.battingOrder}
              prefix="b"
              players={batters}
              length={9}
            />
          </AccordionSection>
          <AccordionSection title={copy.rotation}>
            <RosterSlots
              teamId={data.team.id}
              playerSaved={playerSaved}
              title={copy.rotation}
              prefix="p"
              players={pitchers}
              length={5}
            />
          </AccordionSection>
        </AccordionGroup>
      </RosterModifiers>
    </FormPanel>
  );
}

function RosterSlots({
  teamId,
  playerSaved,
  title,
  prefix,
  players,
  length,
}: {
  teamId: string;
  playerSaved: () => void;
  title: string;
  prefix: string;
  players: ManagedPlayer[];
  length: number;
}) {
  const [ids, setIds] = useState(players.map(({ id }) => id));
  function select(index: number, selected: string) {
    const next = [...ids];
    const previous = ids.indexOf(selected);
    next[previous] = ids[index];
    next[index] = selected;
    setIds(next);
  }
  return (
    <fieldset>
      <legend>{title}</legend>
      <ol className="management-list management-roster-list">
        {ids.slice(0, length).map((id, index) => (
          <li key={index}>
            <div className="management-roster-player">
              <label>
                {copy.slot(title, index + 1)}
                <select
                  name={`${prefix}${index}`}
                  value={id}
                  onChange={(event) => select(index, event.target.value)}
                >
                  {players.map(({ id, profile }) => (
                    <option value={id} key={id}>
                      {String(profile.name)} · {String(profile.position ?? 'P')}
                    </option>
                  ))}
                </select>
              </label>
              <PlayerQuirkBadges
                quirks={
                  players.find((player) => player.id === id)?.profile.quirks as
                    PlayerQuirk[] | undefined
                }
              />
            </div>
            <div className="management-roster-actions">
              <RosterModifierBadge id={id} />
              <EditorDrillIn
                id={`player-${id}`}
                title={String(players.find((player) => player.id === id)?.profile.name)}
              >
                <PlayerEditorScreen
                  path={`/api/manage/teams/${teamId}/players/${id}`}
                  onSaved={playerSaved}
                />
              </EditorDrillIn>
            </div>
          </li>
        ))}
      </ol>
    </fieldset>
  );
}
