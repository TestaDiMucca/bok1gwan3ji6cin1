import { useRef, useState } from 'react';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { farmCopy as farmText } from '#copy/en/farms';
import { EditorSection as FarmEditorSection } from '#components/management/editors/editor-section';
import { EditorDialog } from '#components/management/editors/editor-dialog';
import { FarmRosterSlots, FarmStatus } from '#components/management/farm-status';
import { IdentityMark } from '#components/portraits/appearance';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { SelectField } from '#components/ui/controls';
import { ReadStatus, SaveStatus } from '#components/management/forms';
import { BatterRosterStats, PitcherRosterStats } from '#components/league/teams/roster-stats';
import type { SeasonBatting, SeasonPitching } from '#models/league/league-stats';
import { RegenerateProspects } from '#components/management/player/regenerate-prospects';
import { Eye } from 'lucide-react';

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

export function FarmAssignments({ teamId }: { teamId: string }) {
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

export function FarmAssignmentModal({
  parentId,
  farmId,
  name,
  refresh,
}: {
  parentId: string;
  farmId: string;
  name: string;
  refresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="farm-name-button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {name}
      </button>
      {open && (
        <EditorDialog
          title={farmText.teams}
          restoreFocus={trigger}
          close={() => {
            setOpen(false);
            refresh();
          }}
        >
          <FarmAssignmentDetails parentId={parentId} farmId={farmId} />
        </EditorDialog>
      )}
    </>
  );
}

function FarmAssignmentDetails({ parentId, farmId }: { parentId: string; farmId: string }) {
  const read = useManagementRead<{ links: FarmLinkData[] }>(
    `/api/manage/teams/${encodeURIComponent(parentId)}/farms`,
  );
  if (!read.data || read.error) return <ReadStatus error={read.error} retry={read.refresh} />;
  const link = read.data.links.find((entry) => entry.farmId === farmId);
  return link ? (
    <FarmAssignmentEditor link={link} teamId={parentId} refresh={read.refresh} />
  ) : (
    <p>{farmText.noLinks}</p>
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
            <span className="portrait-identity">
              <strong>{player.name}</strong>
              {player.publicKnown && (
                <span role="img" aria-label={farmText.knownPlayer} title={farmText.knownPlayer}>
                  <Eye size={16} aria-hidden="true" />
                </span>
              )}
            </span>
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
