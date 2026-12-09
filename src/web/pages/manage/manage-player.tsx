import {
  neutralPlayerArtwork,
  PlayerPortraitEditor,
} from '#components/management/artwork/player-portrait-editor';
import type { PlayerArtwork } from '#models/artwork';
import { FieldTooltip, MultiSelectDropdown, TooltipScope } from '#components/ui/menu-controls';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { CityOptions } from '#components/management/club-fields';
import {
  EditPrompt,
  FormPanel,
  ManagementPage,
  ReadStatus,
  SaveStatus,
} from '#components/management/forms';
import {
  batterPositions,
  PlayerCoreFields,
} from '#components/management/player/player-core-fields';
import { traitRating, traitScale, traitScore } from '#helpers/trait-scale';
import type { PlayerTraits } from '#models/player-profile';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead, useManagementWrite, useUnsavedEdits } from '#hooks/use-management';
import type { ManagedPlayer, ManagedTeam, WorldCity } from '#models/management';

const traitBounds = [traitScale.minimum, traitScale.maximum] as const;
const groups = {
  battingProfile: { contact: [-1, 1], power: [-1, 1], boxSetup: [1, 1.25] },
  pitchingProfile: {
    whiff: [-1, 1],
    groundBallTendency: [-1, 1],
    command: [-1, 1],
    delivery: [-1, 1],
    pitchPace: [1, 2],
    stretchPace: [1, 1.2],
  },
  fieldingProfile: { handling: [-1, 1], arm: [-1, 1], exchange: [-1, 1] },
  traits: {
    strength: traitBounds,
    speed: traitBounds,
    reads: traitBounds,
    riskAppetite: traitBounds,
    composure: traitBounds,
  },
} as const;
type PitchKind = keyof typeof copy.pitchKinds;
type PitchFields = { kind: PitchKind; velocity: number };

export function ManagePlayerPage() {
  const { id, player } = useParams();
  const path = id ? `/api/manage/teams/${id}/players/${player}` : `/api/manage/players/${player}`;
  const read = useManagementRead<{
    player: ManagedPlayer;
    cities: WorldCity[];
    team?: ManagedTeam;
    portraitCaps?: boolean;
  }>(path);
  const data = read.data;
  const trail = data?.team
    ? [
        { href: '/manage/leagues', label: copy.leagues },
        { href: `/manage/teams/${data.team.id}`, label: data.team.name },
      ]
    : [{ href: '/manage/players', label: copy.players }];
  return (
    <ManagementPage title={data ? String(data.player.profile.name) : copy.players} trail={trail}>
      {data ? (
        <PlayerForm
          key={`${player}-${data.player.revision}`}
          path={path}
          {...data}
          refresh={read.refresh}
        />
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}

function PlayerForm({
  team,
  path,
  player,
  cities,
  portraitCaps,
  refresh,
}: {
  team?: ManagedTeam;
  portraitCaps?: boolean;
  path: string;
  player: ManagedPlayer;
  cities: WorldCity[];
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const changes = useUnsavedEdits();
  const navigate = useNavigate();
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
    const result = await form.write(path, 'PUT', {
      revision: player.revision,
      profile: { ...input, portrait: artwork, ...(pitching && { repertoire: pitches }) },
    });
    if (result.ok) {
      changes.mark('profile', false);
      refresh();
    }
  }
  async function replace(generate: boolean) {
    if (!team || !window.confirm(copy.confirmRemove)) return;
    const result = await form.write(`${path}/replace`, 'POST', {
      revision: team.revision,
      generate,
    });
    if (result.ok) void navigate(`/manage/teams/${team.id}`);
  }
  if (player.retired) return <p>{copy.retired}</p>;
  return (
    <>
      <EditPrompt blocker={changes.blocker} />
      <FormPanel
        note={
          team
            ? copy.rosterTiming
            : player.reserveLeague
              ? copy.unsignedReserve(player.reserveLeague.name)
              : copy.unsigned
        }
        submit={(fields) => void submit(fields)}
        pending={form.pending || uploading}
        status={<SaveStatus {...form} />}
        change={() => changes.mark('profile', true)}
      >
        <IdentityFields
          player={player}
          cities={cities}
          changed={() => changes.mark('profile', true)}
          build={(key, value) => setBuild((current) => ({ ...current, [key]: value }))}
        />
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
        {pitching && (
          <PitchEditor
            pitches={pitches}
            setPitches={(next) => {
              setPitches(next);
              changes.mark('profile', true);
            }}
          />
        )}
        {team && (
          <div className="management-wide management-inline">
            <button type="button" disabled={changes.blocked} onClick={() => void replace(true)}>
              {copy.replace}
            </button>
            <button
              type="button"
              disabled={changes.blocked || player.slot <= (pitching ? 5 : 9)}
              onClick={() => void replace(false)}
            >
              {copy.retire}
            </button>
          </div>
        )}
      </FormPanel>
    </>
  );
}

function IdentityFields({
  player,
  cities,
  changed,
  build,
}: {
  player: ManagedPlayer;
  cities: WorldCity[];
  changed: () => void;
  build: (key: 'height' | 'weight', value?: number) => void;
}) {
  const { profile } = player;
  const [position, setPosition] = useState(String(profile.position ?? ''));
  const [secondary, setSecondary] = useState<string[]>(
    (player.profile.secondaryPositions as string[] | undefined) ??
      (player.profile.trainedPositions as string[] | undefined) ??
      [],
  );
  const text = (key: string) => String(profile[key] ?? '');
  return (
    <fieldset className="management-fields">
      <legend>{copy.general}</legend>
      <PlayerCoreFields
        player={player}
        onPositionChange={(next) => {
          setPosition(next);
          setSecondary((current) => current.filter((value) => value !== next));
        }}
      />
      <label>
        {copy.nickname}
        <input name="nickname" defaultValue={text('nickname')} />
      </label>
      <label>
        {copy.hometown}
        <select name="hometown" defaultValue={text('hometown')}>
          <option value="">{copy.none}</option>
          <CityOptions cities={cities} />
        </select>
      </label>
      <label>
        {copy.height}
        <input
          name="height"
          type="number"
          min="100"
          max="250"
          defaultValue={text('height')}
          onChange={(event) => build('height', event.target.valueAsNumber || undefined)}
        />
      </label>
      <label>
        {copy.weight}
        <input
          name="weight"
          type="number"
          min="40"
          max="200"
          defaultValue={text('weight')}
          onChange={(event) => build('weight', event.target.valueAsNumber || undefined)}
        />
      </label>
      <label>
        {copy.hobbies}
        <input name="hobbies" defaultValue={text('hobbies')} />
      </label>
      {player.role === 'batter' && (
        <>
          <div className="management-dropdown-field">
            <span>{copy.secondaryPositions}</span>
            <MultiSelectDropdown
              label={copy.secondaryPositions}
              summary={secondary.length ? copy.positionsSelected(secondary.length) : copy.none}
              name="secondaryPositions"
              options={batterPositions.filter((value) => value !== position)}
              selected={secondary}
              change={(value) => {
                setSecondary(value);
                changed();
              }}
            />
          </div>
        </>
      )}
    </fieldset>
  );
}

function RatingFields({
  group,
  fields,
  values,
}: {
  group: keyof typeof groups;
  fields: Readonly<Record<string, readonly [number, number]>>;
  values?: Record<string, number>;
}) {
  const isTrait = group === 'traits';
  return (
    <fieldset className="management-fields">
      <legend>{copy.profileGroups[group]}</legend>
      {isTrait && <p className="management-wide management-subtext">{copy.traitScaleHelp}</p>}
      {Object.entries(fields).map(([rating, [min, max]]) => {
        const field = rating as keyof typeof copy.ratingLabels;
        return (
          <label key={rating}>
            <FieldTooltip label={copy.ratingLabels[field]} text={copy.ratingHelp[field]} />
            <input
              name={`${group}.${rating}`}
              type="number"
              step="0.01"
              min={min}
              max={max}
              defaultValue={isTrait ? traitScore(values?.[rating]) : values?.[rating]}
            />
          </label>
        );
      })}
    </fieldset>
  );
}

function PitchEditor({
  pitches,
  setPitches,
}: {
  pitches: PitchFields[];
  setPitches: (value: PitchFields[]) => void;
}) {
  const kinds = Object.keys(copy.pitchKinds) as PitchKind[];
  const available = kinds.find((kind) => !pitches.some((pitch) => pitch.kind === kind));
  function patch(index: number, update: Partial<PitchFields>) {
    setPitches(
      pitches.map((pitch, current) => (current === index ? { ...pitch, ...update } : pitch)),
    );
  }
  return (
    <fieldset className="management-fields">
      <legend>{copy.repertoire}</legend>
      {pitches.map(({ kind, velocity }, index) => (
        <fieldset key={index}>
          <legend>{copy.pitchKinds[kind]}</legend>
          <select
            aria-label={copy.repertoire}
            value={kind}
            disabled={index === 0}
            onChange={(event) => patch(index, { kind: event.target.value as PitchKind })}
          >
            {kinds.map((value) => (
              <option
                key={value}
                value={value}
                disabled={value !== kind && pitches.some((pitch) => pitch.kind === value)}
              >
                {copy.pitchKinds[value]}
              </option>
            ))}
          </select>
          <label>
            {copy.velocity}
            <input
              type="number"
              value={velocity}
              min="45"
              max="105"
              required
              onChange={(event) => patch(index, { velocity: Number(event.target.value) })}
            />
          </label>
          {index > 0 && (
            <button
              type="button"
              onClick={() => setPitches(pitches.filter((_, at) => at !== index))}
            >
              {copy.removePitch}
            </button>
          )}
        </fieldset>
      ))}
      {available && (
        <button
          type="button"
          onClick={() => setPitches([...pitches, { kind: available, velocity: 77 }])}
        >
          {copy.addPitch}
        </button>
      )}
    </fieldset>
  );
}

function profileFromForm(fields: FormData, previousTraits?: PlayerTraits) {
  const profile: Record<string, unknown> = {
    ...Object.fromEntries(fields),
    secondaryPositions: fields.getAll('secondaryPositions'),
  };
  for (const key of ['age', 'height', 'weight'])
    profile[key] = fields.get(key) ? Number(fields.get(key)) : undefined;
  for (const [group, ratings] of Object.entries(groups)) {
    profile[group] = Object.fromEntries(
      Object.keys(ratings).flatMap((rating) => {
        const value = fields.get(`${group}.${rating}`);
        delete profile[`${group}.${rating}`];
        if (!value) return [];
        const number = Number(value);
        const stored =
          group === 'traits'
            ? traitRating(number, previousTraits?.[rating as keyof PlayerTraits])
            : number;
        return stored === undefined ? [] : [[rating, stored]];
      }),
    );
  }
  return profile;
}
