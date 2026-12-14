import { useFormChanges } from '#hooks/use-form-changes';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { editorCopy } from '#copy/en/editors';
import { QuirkEditor } from './quirk-editor.tsx';
import type { PlayerQuirk } from '#models/differentiation';
import {
  neutralPlayerArtwork,
  PlayerPortraitEditor,
} from '#components/management/artwork/player-portrait-editor';
import type { PlayerArtwork } from '#models/artwork';
import { TooltipScope } from '#components/ui/menu-controls';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import type { PlayerTraits } from '#models/player-profile';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import type { ManagedPlayer, ManagedTeam, WorldCity } from '#models/management';
import {
  IdentityFields,
  RatingFields,
  PitchEditor,
  profileFromForm,
  groups,
  type PitchFields,
} from './player-fields.tsx';
export interface PlayerEditorData {
  player: ManagedPlayer;
  cities: WorldCity[];
  team?: ManagedTeam;
  portraitCaps?: boolean;
}
export function PlayerEditorScreen({ path, onSaved }: { path: string; onSaved?: () => void }) {
  const read = useManagementRead<PlayerEditorData>(path, true);
  return read.data ? (
    <PlayerForm
      key={read.data.player.revision}
      path={path}
      {...read.data}
      refresh={() => {
        read.refresh();
        onSaved?.();
      }}
    />
  ) : (
    <ReadStatus error={read.error} retry={read.refresh} />
  );
}
export function PlayerForm({
  team,
  path,
  player,
  cities,
  portraitCaps,
  refresh,
  onStageSave,
}: {
  team?: ManagedTeam;
  portraitCaps?: boolean;
  path: string;
  player: ManagedPlayer;
  cities: WorldCity[];
  refresh: () => void;
  onStageSave?: (profile: Record<string, unknown>) => void;
}) {
  const form = useManagementWrite();
  const changes = useFormChanges();
  const editor = useEditorNavigation();
  const navigate = useNavigate();
  const [quirksEdited, setQuirksEdited] = useState(false);
  const [quirks, setQuirks] = useState((player.profile.quirks as PlayerQuirk[] | undefined) ?? []);
  const [pitches, setPitches] = useState(
    (player.profile.repertoire as PitchFields[] | undefined) ?? [],
  );
  const [artwork, setArtwork] = useState(
    (player.profile.portrait as PlayerArtwork | undefined) ?? neutralPlayerArtwork,
  );
  const [uploading, setUploading] = useState(false);
  const [build, setBuild] = useState({
    height: Number(player.profile.height) || undefined,
    weight: Number(player.profile.weight) || undefined,
  });
  const pitching = player.role === 'pitcher';
  async function submit(fields: FormData) {
    const input = profileFromForm(fields, player.profile.traits as PlayerTraits | undefined);
    delete input.quirkKeys;
    if (onStageSave) {
      onStageSave({
        ...player.profile,
        ...input,
        quirks,
        quirksEdited,
        portrait: artwork,
        ...(pitching && { repertoire: pitches }),
      });
      changes.mark('profile', false);
      editor?.saved();
      return;
    }
    const result = await form.write(path, 'PUT', {
      revision: player.revision,
      profile: {
        ...input,
        quirks,
        quirksEdited,
        portrait: artwork,
        ...(pitching && { repertoire: pitches }),
      },
    });
    if (result.ok) {
      changes.mark('profile', false);
      refresh();
      editor?.saved();
    }
  }
  async function reroll() {
    const result = await form.write(`${path}/reroll`, 'POST', { revision: player.revision });
    if (result.ok) refresh();
  }
  async function rerollAbilities() {
    const result = await form.write(`${path}/reroll-abilities`, 'POST', {
      revision: player.revision,
    });
    if (result.ok) refresh();
  }
  async function retire() {
    if (!team || !window.confirm(copy.confirmRemove)) return;
    const result = await form.write(`${path}/replace`, 'POST', {
      revision: team.revision,
      generate: false,
    });
    if (result.ok) void navigate(`/manage/teams/${team.id}`);
  }

  if (player.retired)
    return (
      <>
        <p>{copy.retired}</p>
        <button type="button" disabled={form.pending} onClick={() => void reroll()}>
          {copy.reroll}
        </button>
        <button type="button" disabled={form.pending} onClick={() => void rerollAbilities()}>
          {copy.rerollAbilities}
        </button>
        <SaveStatus {...form} />
      </>
    );
  return (
    <>
      <FormPanel
        note={onStageSave ? undefined : team ? copy.rosterTiming : copy.unsigned}
        action={onStageSave ? editorCopy.done : copy.save}
        submit={(fields) => void submit(fields)}
        pending={form.pending || uploading}
        status={<SaveStatus {...form} />}
        change={() => changes.mark('profile', true)}
      >
        <AccordionGroup defaultOpen={[editorCopy.identity]}>
          <AccordionSection title={editorCopy.identity}>
            <IdentityFields
              player={player}
              cities={cities}
              changed={() => changes.mark('profile', true)}
              build={(key, value) => setBuild((current) => ({ ...current, [key]: value }))}
            />
          </AccordionSection>
          <AccordionSection title={editorCopy.artwork}>
            <PlayerPortraitEditor
              artwork={artwork}
              identity={team ?? { portraitCaps }}
              {...build}
              busy={setUploading}
              change={(next) => {
                setArtwork(next);
                changes.mark('profile', true);
              }}
            />
          </AccordionSection>
          <AccordionSection title={editorCopy.ratings}>
            <TooltipScope>
              {Object.entries(groups).map(([group, fields]) => (
                <RatingFields
                  key={group}
                  group={group as keyof typeof groups}
                  fields={fields}
                  values={player.profile[group] as Record<string, number> | undefined}
                />
              ))}
            </TooltipScope>
          </AccordionSection>
          <AccordionSection title={editorCopy.options}>
            <QuirkEditor
              role={player.role}
              twoWay={Boolean(player.profile.twoWay)}
              quirks={quirks}
              change={(next) => {
                setQuirks(next);
                setQuirksEdited(true);
                changes.mark('profile', true);
              }}
            />
            {pitching && (
              <PitchEditor
                pitches={pitches}
                setPitches={(next) => {
                  setPitches(next);
                  changes.mark('profile', true);
                }}
              />
            )}
          </AccordionSection>
        </AccordionGroup>
        {!onStageSave && (
          <PlayerActions
            player={player}
            team={team}
            blocked={changes.blocked}
            pending={form.pending}
            uploading={uploading}
            reroll={reroll}
            rerollAbilities={rerollAbilities}
            retire={retire}
          />
        )}
      </FormPanel>
    </>
  );
}

function PlayerActions({
  player,
  team,
  blocked,
  pending,
  uploading,
  reroll,
  rerollAbilities,
  retire,
}: {
  player: ManagedPlayer;
  team?: ManagedTeam;
  blocked: boolean;
  pending: boolean;
  uploading: boolean;
  reroll: () => Promise<void>;
  rerollAbilities: () => Promise<void>;
  retire: () => Promise<void>;
}) {
  return (
    <div className="management-wide management-inline">
      <button
        type="button"
        disabled={blocked || pending || uploading}
        onClick={() => void reroll()}
      >
        {copy.reroll}
      </button>
      <button
        type="button"
        disabled={blocked || pending || uploading}
        onClick={() => void rerollAbilities()}
      >
        {copy.rerollAbilities}
      </button>
      {team && (
        <button
          type="button"
          disabled={blocked || pending || player.slot <= (player.role === 'pitcher' ? 5 : 9)}
          onClick={() => void retire()}
        >
          {copy.retire}
        </button>
      )}
    </div>
  );
}
