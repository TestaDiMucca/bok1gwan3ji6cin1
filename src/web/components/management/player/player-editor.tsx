import { useFormChanges } from '#hooks/use-form-changes';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { editorCopy } from '#copy/en/editors';
import { QuirkEditor } from './quirk-editor.tsx';
import { DisciplineEditor } from './discipline-editor.tsx';
import type { Tactic } from '#models/discipline';
import type { PlayerQuirk } from '#models/differentiation';
import {
  neutralPlayerArtwork,
  PlayerPortraitEditor,
} from '#components/management/artwork/player-portrait-editor';
import type { PlayerArtwork } from '#models/artwork';
import { TooltipScope } from '#components/ui/menu-controls';
import { Fragment, useState } from 'react';
import { useNavigate } from 'react-router';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import type { PlayerTraits } from '#models/player-profile';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import type { ManagedPlayer, ManagedTeam, WorldCity } from '#models/management';
import { ecosystemLabels, leagueEcosystems } from '#models/league/ecosystem';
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
export function PlayerGeneral({
  path,
  player,
  team,
  refresh,
  abilitiesOnly = false,
}: {
  path: string;
  player: ManagedPlayer;
  team?: ManagedTeam;
  refresh: () => void;
  abilitiesOnly?: boolean;
}) {
  const form = useManagementWrite();
  const navigate = useNavigate();
  async function run(action: 'reroll' | 'reroll-abilities' | 'retire') {
    if (action === 'reroll' && !window.confirm(copy.confirmReroll)) return;
    if (action === 'reroll-abilities' && !window.confirm(copy.confirmRerollAbilities)) return;
    if (action === 'retire' && !window.confirm(copy.confirmRemove)) return;
    const result = await form.write<{ retirementPending: boolean }>(`${path}/${action}`, 'POST', {
      revision: action === 'retire' && team ? team.revision : player.revision,
    });
    if (result.ok) {
      if (action === 'retire' && !result.result?.retirementPending && team)
        void navigate(`/manage/players/${player.id}`);
      refresh();
    }
  }
  if (abilitiesOnly)
    return (
      <>
        <button
          type="button"
          disabled={form.pending || player.retired}
          onClick={() => void run('reroll-abilities')}
        >
          {copy.rerollAbilities}
        </button>
        <SaveStatus {...form} />
      </>
    );
  return (
    <section className="league-panel management-panel">
      <h2>{copy.general}</h2>
      {player.retired && <p>{copy.retired}</p>}
      {player.retirementPending && <p>{copy.retirementScheduled}</p>}
      <div className="management-actions">
        <button type="button" disabled={form.pending} onClick={() => void run('reroll')}>
          {copy.reroll}
        </button>
        {!player.retired && !player.retirementPending && (
          <button type="button" disabled={form.pending} onClick={() => void run('retire')}>
            {copy.retire}
          </button>
        )}
        <SaveStatus {...form} />
      </div>
    </section>
  );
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
  section = 'all',
}: {
  team?: ManagedTeam;
  portraitCaps?: boolean;
  path: string;
  player: ManagedPlayer;
  cities: WorldCity[];
  refresh: () => void;
  onStageSave?: (profile: Record<string, unknown>) => void;
  section?: 'all' | 'identity' | 'skills';
}) {
  const form = useManagementWrite();
  const changes = useFormChanges();
  const editor = useEditorNavigation();
  const [quirksEdited, setQuirksEdited] = useState(false);
  const [tactics, setTactics] = useState<readonly Tactic[]>(player.disciplineTactics ?? []);
  const discipline = disciplineFormValues(player.disciplineTactics, tactics);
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
    const parsed = profileFromForm(fields, player.profile.traits as PlayerTraits | undefined);
    const input =
      section === 'all'
        ? parsed
        : section === 'skills'
          ? {
              ...player.profile,
              ...Object.fromEntries(Object.keys(groups).map((key) => [key, parsed[key]])),
            }
          : {
              ...player.profile,
              ...Object.fromEntries(
                Object.entries(parsed).filter(
                  ([key]) =>
                    !Object.hasOwn(groups, key) &&
                    key !== 'secondaryPositions' &&
                    key !== 'interests',
                ),
              ),
              secondaryPositions: parsed.secondaryPositions,
              interests: parsed.interests,
            };
    delete input.quirkKeys;
    if (onStageSave) {
      onStageSave({
        ...player.profile,
        ...input,
        ...discipline,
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
      ...(section !== 'skills' &&
        !onStageSave && {
          eligibleEcosystems: fields.getAll('eligibleEcosystems'),
        }),
      profile: {
        ...input,
        ...discipline,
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
  if (player.retired)
    return (
      <>
        <p>{copy.retired}</p>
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
        <AccordionGroup
          defaultOpen={[section === 'skills' ? editorCopy.ratings : editorCopy.identity]}
        >
          {section !== 'skills' && (
            <AccordionSection title={editorCopy.identity}>
              <EligibilityFields enabled={!onStageSave} player={player} />
              <IdentityFields
                player={player}
                cities={cities}
                changed={() => changes.mark('profile', true)}
                build={(key, value) => setBuild((current) => ({ ...current, [key]: value }))}
              />
            </AccordionSection>
          )}
          {section !== 'skills' && (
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
          )}
          {section !== 'identity' && (
            <Fragment>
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
            </Fragment>
          )}
          {section !== 'identity' && (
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
              <DisciplineEditor
                role={player.role}
                selected={discipline.disciplineTactics}
                change={(next) => {
                  setTactics(next);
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
          )}
        </AccordionGroup>
      </FormPanel>
    </>
  );
}

function EligibilityFields({ enabled, player }: { enabled: boolean; player: ManagedPlayer }) {
  if (!enabled) return null;
  return (
    <fieldset className="management-fields">
      <legend>Eligible ecosystems</legend>
      {leagueEcosystems.map((ecosystem) => (
        <label key={ecosystem}>
          <input
            type="checkbox"
            name="eligibleEcosystems"
            value={ecosystem}
            defaultChecked={(player.eligibleEcosystems ?? ['men']).includes(ecosystem)}
          />{' '}
          {ecosystemLabels[ecosystem]}
        </label>
      ))}
    </fieldset>
  );
}

function disciplineFormValues(existing: readonly Tactic[] | undefined, tactics: readonly Tactic[]) {
  return existing === undefined ? {} : { disciplineTactics: tactics };
}
