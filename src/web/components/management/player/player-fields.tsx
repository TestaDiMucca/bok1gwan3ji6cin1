import { InterestSelect } from '#components/cities/interest-select';
import { FieldTooltip, MultiSelectDropdown } from '#components/ui/menu-controls';
import { useState } from 'react';
import { CityOptions } from '#components/management/club-fields';
import { batterPositions, PlayerCoreFields } from './player-core-fields.tsx';
import { traitRating, traitScale } from '#helpers/trait-scale';
import { TraitRatingFields } from '#components/management/trait-rating-fields';
import type { PlayerTraits } from '#models/player-profile';
import { pitchTypes, pitchVelocityBounds } from '#models/pitch-types';
import { managementCopy as copy } from '#copy/en/management';
import type { ManagedPlayer, WorldCity } from '#models/management';
const traitBounds = [traitScale.minimum, traitScale.maximum] as const;
export const groups = {
  battingProfile: { contact: [-1, 1], power: [-1, 1], zoneCoverage: [-1, 1], boxSetup: [1, 1.25] },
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
export type PitchFields = { kind: PitchKind; velocity: number; usage?: number; quality?: number };

export function IdentityFields({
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
  const [interests, setInterests] = useState<readonly string[]>(
    (profile.interests as string[] | undefined) ?? [],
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
      {(profile.birthplace as import('#models/birthplace').Birthplace | undefined)?.kind ===
        'abroad' && (
        <label>
          {copy.abroadPlace}
          <input
            name="abroadPlace"
            defaultValue={(profile.birthplace as { placeName: string }).placeName}
          />
        </label>
      )}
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
      <div className="management-dropdown-field">
        <span>{copy.interests}</span>
        <InterestSelect
          maxSelected={4}
          value={interests}
          change={(next) => {
            setInterests(next);
            changed();
          }}
        />
      </div>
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

export function RatingFields({
  group,
  fields,
  values,
}: {
  group: keyof typeof groups;
  fields: Readonly<Record<string, readonly [number, number]>>;
  values?: Record<string, number>;
}) {
  const isTrait = group === 'traits';
  if (isTrait)
    return (
      <>
        <TraitRatingFields
          legend={copy.profileGroups[group]}
          description={copy.traitScaleHelp}
          fields={Object.keys(fields).map((rating) => ({
            key: rating,
            label: copy.ratingLabels[rating as keyof typeof copy.ratingLabels],
          }))}
          values={values}
          namePrefix={group}
        />
      </>
    );
  return (
    <fieldset className="management-fields">
      <legend>{copy.profileGroups[group]}</legend>
      {Object.entries(fields).map(([rating, [min, max]]) => {
        const field = rating as keyof typeof copy.ratingHelp;
        return (
          <label key={rating}>
            <FieldTooltip label={copy.ratingLabels[field]} text={copy.ratingHelp[field]} />
            <input
              name={`${group}.${rating}`}
              type="number"
              step="any"
              min={min}
              max={max}
              defaultValue={values?.[rating]}
            />
          </label>
        );
      })}
    </fieldset>
  );
}

export function PitchEditor({
  pitches,
  setPitches,
}: {
  pitches: PitchFields[];
  setPitches: (value: PitchFields[]) => void;
}) {
  const kinds = Object.keys(copy.pitchKinds) as PitchKind[];
  const available = kinds.find(
    (kind) =>
      !pitches.some((pitch) => pitch.kind === kind) &&
      (kind !== 'knuckleball' || pitches.length < 3),
  );
  function patch(index: number, update: Partial<PitchFields>) {
    setPitches(
      pitches.map((pitch, current) => (current === index ? { ...pitch, ...update } : pitch)),
    );
  }
  function velocityFor(kind: PitchKind) {
    return pitchTypes[kind].referenceMph;
  }
  return (
    <fieldset className="management-fields">
      <legend>{copy.repertoire}</legend>
      {pitches.map(({ kind, velocity, usage, quality }, index) => (
        <fieldset key={index}>
          <legend>{copy.pitchKinds[kind]}</legend>
          <select
            aria-label={copy.repertoire}
            value={kind}
            onChange={(event) => {
              const next = event.target.value as PitchKind;
              patch(index, { kind: next, velocity: velocityFor(next) });
            }}
          >
            {kinds.map((value) => (
              <option
                key={value}
                value={value}
                disabled={
                  value !== kind &&
                  (pitches.some((pitch) => pitch.kind === value) ||
                    (value === 'knuckleball' && pitches.length > 3))
                }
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
              min={
                velocity < pitchVelocityBounds(kind)[0] || velocity > pitchVelocityBounds(kind)[1]
                  ? 45
                  : pitchVelocityBounds(kind)[0]
              }
              max={
                velocity < pitchVelocityBounds(kind)[0] || velocity > pitchVelocityBounds(kind)[1]
                  ? 105
                  : pitchVelocityBounds(kind)[1]
              }
              required
              onChange={(event) => patch(index, { velocity: Number(event.target.value) })}
            />
          </label>
          <label>
            {copy.pitchUsage}
            <input
              type="number"
              step="any"
              min="0"
              max="1"
              value={usage ?? ''}
              onChange={(event) =>
                patch(index, {
                  usage: event.target.value === '' ? undefined : Number(event.target.value),
                })
              }
            />
          </label>
          <label>
            {copy.pitchQuality}
            <input
              type="number"
              step="any"
              min="-1"
              max="1"
              value={quality ?? ''}
              onChange={(event) =>
                patch(index, {
                  quality: event.target.value === '' ? undefined : Number(event.target.value),
                })
              }
            />
          </label>
          {pitches.length > 1 && (
            <button
              type="button"
              onClick={() => setPitches(pitches.filter((_, at) => at !== index))}
            >
              {copy.removePitch}
            </button>
          )}
        </fieldset>
      ))}
      {available &&
        pitches.length < (pitches.some(({ kind }) => kind === 'knuckleball') ? 3 : 5) && (
          <button
            type="button"
            onClick={() =>
              setPitches([...pitches, { kind: available, velocity: velocityFor(available) }])
            }
          >
            {copy.addPitch}
          </button>
        )}
    </fieldset>
  );
}

export function profileFromForm(fields: FormData, previousTraits?: PlayerTraits) {
  const profile: Record<string, unknown> = {
    ...Object.fromEntries(fields),
    secondaryPositions: fields.getAll('secondaryPositions'),
    interests: fields.getAll('interests'),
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
