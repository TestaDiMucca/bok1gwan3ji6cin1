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
import { SelectField } from '#components/ui/controls';
import { farmCopy as farmText } from '#copy/en/farms';
import { EditorSection as FarmEditorSection } from '#components/management/editors/editor-section';
import { FarmRosterSlots, FarmStatus } from '#components/management/farm-status';
import { BatterRosterStats, PitcherRosterStats } from '#components/league/teams/roster-stats';
import type { SeasonBatting, SeasonPitching } from '#models/league/league-stats';
import { FrontOfficePolicySection } from '#components/management/front-office-policy';
import { ClubBudgetSection } from '#components/management/club-budget';
import { CommissionerContractSection } from '#components/management/commissioner-contracts';
import { ClosureAction } from '#components/management/closure-action';
import { useTeamQuirksAction } from '#components/management/player/team-quirks-action';
import { RegenerateProspects } from '#components/management/player/regenerate-prospects';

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
  return (
    <ManagementPage title={copy.teams}>
      {(!read.data || read.error) && <ReadStatus error={read.error} retry={read.refresh} />}
      {read.data?.length === 0 && <p>{copy.noTeams}</p>}
      {read.data?.map((league) => (
        <section key={league.id} className="league-panel management-panel">
          <div className="manage-league-heading">
            <h2>{league.name}</h2>
            <ClassBadge classification={league.classification} />
          </div>
          <ul className="management-list">
            {league.divisions
              .flatMap((division) => division.teams)
              .filter((team) => !past.data?.some(({ id }) => id === team.id))
              .map((team) => (
                <li key={team.id}>
                  <Link
                    className="portrait-identity"
                    to={`/manage/teams/${encodeURIComponent(team.id)}`}
                  >
                    <IdentityMark kind="club" identity={team} />
                    {team.name}
                  </Link>
                </li>
              ))}
          </ul>
        </section>
      ))}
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
  const read = useManagementRead<TeamEditorData>(`/api/manage/teams/${id}`);
  const changes = useFormChanges();
  const data = read.data;
  const quirks = useTeamQuirksAction(id ?? '', data?.team.revision ?? 0, read.refresh);
  const trail = [{ href: '/manage/teams', label: copy.teams }];
  return (
    <ManagementPage title={data?.team.name ?? copy.clubs} trail={trail}>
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
          <ClubBudgetSection teamId={data.team.id} />
          <CommissionerContractSection teamId={data.team.id} />
          <FarmAssignments teamId={data.team.id} />
          <section className="league-panel management-panel">
            <h2>{copy.players}</h2>
            <ul className="management-list">
              {data.players.map((player) => (
                <li key={player.id}>
                  <Link to={`/manage/teams/${data.team.id}/players/${player.id}`}>
                    {String(player.profile.name)}
                  </Link>{' '}
                  <span className="management-subtext">
                    {player.retired ? copy.retired : String(player.profile.position ?? 'P')}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}

interface FarmRosterEntry {
  id: string;
  publicKnown: boolean;
  name: string;
  role: 'batter' | 'pitcher';
  position: string;
  slot: number;
  revision: number;
  batting: SeasonBatting | null;
  pitching: SeasonPitching | null;
}

interface FarmLinkData {
  parentId: string;
  parentName: string;
  parentLogoId: string | null;
  parentPrimaryColor: string;
  parentSecondaryColor: string;
  farmId: string;
  farmName: string;
  kind: string;
  active: boolean;
  status?: string;
  completedPlayers: number;
  requiredPlayers: number;
  blockedReason?: string;
  latestDecision?: { kind: string; parentPlayer: string; farmPlayer: string; at: number };
  parentRoster: FarmRosterEntry[];
  farmRoster: FarmRosterEntry[];
}

function FarmAssignments({ teamId }: { teamId: string }) {
  const read = useManagementRead<{ links: FarmLinkData[] }>(
    `/api/manage/teams/${encodeURIComponent(teamId)}/farms`,
  );
  const selectedLink = read.data?.links.find(({ active }) => active) ?? read.data?.links[0];
  return (
    <FarmEditorSection
      title={farmText.teams}
      disabled={read.refreshing || Boolean(read.error)}
      summary={
        selectedLink ? (
          <div className="farm-team-summary">
            <p className="portrait-identity">
              <span role="img" aria-label={selectedLink.parentName}>
                <IdentityMark kind="club" identity={parentIdentity(selectedLink)} />
              </span>
              <strong>{selectedLink.farmName}</strong>
              <FarmStatus
                status={
                  selectedLink.active ? (selectedLink.status ?? 'active') : 'inactive reserve'
                }
              />
            </p>
            {selectedLink.kind === 'automatic' && (
              <FarmRosterSlots
                completed={selectedLink.completedPlayers}
                required={selectedLink.requiredPlayers}
              />
            )}
          </div>
        ) : (
          <p>{farmText.noLinks}</p>
        )
      }
    >
      {!read.data ? (
        <ReadStatus error={read.error} retry={read.refresh} />
      ) : read.data.links.length ? (
        read.data.links.map((link) => (
          <FarmAssignmentEditor
            key={`${link.parentId}:${link.farmId}`}
            link={link}
            teamId={teamId}
            refresh={read.refresh}
          />
        ))
      ) : (
        <p>{farmText.noLinks}</p>
      )}
    </FarmEditorSection>
  );
}

function FarmAssignmentEditor({
  link,
  teamId,
  refresh,
}: {
  link: FarmLinkData;
  teamId: string;
  refresh: () => void;
}) {
  const parentPositions = new Map(link.parentRoster.map((player) => [player.id, player]));
  const parentOptions = link.parentRoster.filter((parent) =>
    link.farmRoster.some((farm) => parent.role === farm.role && parent.position === farm.position),
  );
  const [parentId, setParentId] = useState(parentOptions[0]?.id ?? '');
  const matchingFarm = link.farmRoster.filter((farm) => {
    const parent = parentPositions.get(parentId);
    return parent && farm.role === parent.role && farm.position === parent.position;
  });
  const [farmId, setFarmId] = useState(matchingFarm[0]?.id ?? '');
  const write = useManagementWrite();
  async function swap() {
    const result = await write.write(
      `/api/manage/teams/${encodeURIComponent(teamId)}/farms/move`,
      'POST',
      {
        parentPlayerId: parentId,
        farmPlayerId: farmId,
        operationKey: crypto.randomUUID(),
      },
    );
    if (result.ok) refresh();
  }
  return (
    <div>
      <section className="league-panel management-panel farm-assignment-summary">
        <dl className="player-bio player-bio-compact">
          <div>
            <dt>{farmText.parent}</dt>
            <dd className="portrait-identity">
              <span role="img" aria-label={link.parentName}>
                <IdentityMark kind="club" identity={parentIdentity(link)} />
              </span>
            </dd>
          </div>
          <div>
            <dt>{farmText.farm}</dt>
            <dd>{link.farmName}</dd>
          </div>
          <div>
            <dt>{farmText.status}</dt>
            <dd>
              <FarmStatus status={link.status ?? (link.active ? 'active' : 'inactive reserve')} />
              {link.blockedReason && (
                <span className="management-subtext">{link.blockedReason}</span>
              )}
            </dd>
          </div>
          {link.kind === 'automatic' && (
            <div>
              <dt>{farmText.roster}</dt>
              <dd>
                <FarmRosterSlots
                  completed={link.completedPlayers}
                  required={link.requiredPlayers}
                />
              </dd>
            </div>
          )}
          {link.latestDecision && (
            <div>
              <dt>{farmText.move}</dt>
              <dd>
                {link.latestDecision.kind} · {link.latestDecision.parentPlayer} /{' '}
                {link.latestDecision.farmPlayer}
              </dd>
            </div>
          )}
        </dl>
      </section>
      <AccordionGroup>
        <AccordionSection title={farmText.parentRoster}>
          <FarmRoster title={link.parentName} roster={link.parentRoster} />
        </AccordionSection>
      </AccordionGroup>
      <FarmRoster title={link.farmName} roster={link.farmRoster} />
      {link.active && link.farmRoster.some(({ publicKnown }) => !publicKnown) && (
        <RegenerateProspects parentId={link.parentId} farmId={link.farmId} refresh={refresh} />
      )}
      {link.active && parentOptions.length > 0 && matchingFarm.length > 0 && (
        <div className="management-form-grid">
          <h3>{farmText.move}</h3>
          <SelectField
            label={farmText.parentPlayer}
            value={parentId}
            onChange={(event) => {
              const id = event.target.value;
              setParentId(id);
              const parent = parentPositions.get(id);
              setFarmId(
                link.farmRoster.find(
                  (player) =>
                    parent && player.role === parent.role && player.position === parent.position,
                )?.id ?? '',
              );
            }}
          >
            {parentOptions.map((player) => (
              <option key={player.id} value={player.id}>
                {player.name} · {player.position}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={farmText.farmPlayer}
            value={farmId}
            onChange={(event) => setFarmId(event.target.value)}
          >
            {matchingFarm.map((player) => (
              <option key={player.id} value={player.id}>
                {player.name} · {player.position}
              </option>
            ))}
          </SelectField>
          <button
            type="button"
            disabled={write.pending || !parentId || !farmId}
            onClick={() => void swap()}
          >
            {farmText.exchange}
          </button>
          <SaveStatus {...write} />
        </div>
      )}
    </div>
  );
}

function FarmRoster({ title, roster }: { title: string; roster: FarmRosterEntry[] }) {
  return (
    <section className="league-panel management-panel">
      <h3>{title}</h3>
      <ul className="management-list farm-roster-list">
        {roster.map((player) => (
          <li key={player.id}>
            <strong>{player.name}</strong>
            <span className="management-subtext">{player.position}</span>
            {player.role === 'batter' ? (
              <BatterRosterStats stats={player.batting} />
            ) : (
              <PitcherRosterStats stats={player.pitching} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function parentIdentity(link: FarmLinkData) {
  return {
    logoId: link.parentLogoId,
    primaryColor: link.parentPrimaryColor,
    secondaryColor: link.parentSecondaryColor,
  };
}

function TeamIdentity({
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
  const [logoId, setLogoId] = useState(team.logoId);
  const [name, setName] = useState(team.name);
  const debouncedName = useDebouncedValue(name);
  const [uploading, setUploading] = useState(false);
  const [colors, setColors] = useState({
    primaryColor: team.primaryColor,
    secondaryColor: team.secondaryColor,
  });
  async function submit(fields: FormData) {
    const result = await form.write(`/api/manage/teams/${team.id}`, 'PUT', {
      ...Object.fromEntries(fields),
      logoId,
      draftRevision,
      revision: team.revision,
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
      title={copy.clubSettings}
      note={`${copy.publishedBranding} ${copy.nextSeason}`}
      change={() => changed(true)}
      submit={(fields) => void submit(fields)}
      pending={form.pending || uploading}
      status={<SaveStatus {...form} />}
      secondaryAction={
        !team.closed &&
        !data.published && (
          <button type="button" onClick={() => void archive()}>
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
              changed(true);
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
      revision,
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
            <EditorDrillIn
              id={`player-${id}`}
              title={String(players.find((player) => player.id === id)?.profile.name)}
            >
              <PlayerEditorScreen
                path={`/api/manage/teams/${teamId}/players/${id}`}
                onSaved={playerSaved}
              />
            </EditorDrillIn>
          </li>
        ))}
      </ol>
    </fieldset>
  );
}
