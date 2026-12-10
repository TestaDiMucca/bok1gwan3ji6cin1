import { MottoField } from './classification-fields.tsx';
import { cityCanHost, type LeagueClass } from '#models/league/classification';
import { useState, type ReactNode } from 'react';
import { generateClubColors } from '#data/generation/club-colors';
import { managementCopy as copy } from '#copy/en/management';
import type { ManagedTeam, WorldCity } from '#models/management';

export function CityOptions({
  cities,
  classification,
  currentCity,
}: {
  cities: readonly WorldCity[];
  classification?: LeagueClass;
  currentCity?: string;
}) {
  return (
    <>
      {cities
        .filter(
          (city) =>
            city.id === currentCity ||
            !classification ||
            cityCanHost(classification, city.hostTier),
        )
        .map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
    </>
  );
}

type ClubColors = Pick<ManagedTeam, 'primaryColor' | 'secondaryColor'>;
export function ClubFields({
  club,
  cities,
  city,
  colors,
  changeColors,
  division,
  focusName,
  onNameChange,
  classification = club?.classification,
}: {
  classification?: LeagueClass;
  club?: ManagedTeam;
  cities: readonly WorldCity[];
  city?: string;
  division?: ReactNode;
  focusName?: boolean;
  onNameChange?: (name: string) => void;
  colors?: ClubColors;
  changeColors?: (colors: ClubColors) => void;
}) {
  const [defaults] = useState(() => generateClubColors(Math.random));
  const cityPicker = (
    <label>
      {copy.city}
      <select
        aria-label={copy.city}
        name="cityId"
        defaultValue={city ?? club?.cityId ?? ''}
        required
      >
        <option value="" disabled>
          {copy.city}
        </option>
        <CityOptions
          cities={cities}
          classification={classification}
          currentCity={city ?? club?.cityId}
        />
      </select>
    </label>
  );
  return (
    <>
      <label>
        {copy.name}
        <input
          name="name"
          defaultValue={club?.name}
          autoFocus={focusName}
          onChange={(event) => onNameChange?.(event.currentTarget.value)}
          required
        />
      </label>
      <label>
        {copy.abbreviation}
        <input
          name="abbreviation"
          defaultValue={club?.abbreviation}
          onBlur={(event) => {
            event.currentTarget.value = event.currentTarget.value.toUpperCase();
          }}
          minLength={2}
          maxLength={8}
          required
        />
      </label>
      {division ? (
        <div className="management-wide management-paired-fields">
          {division}
          {cityPicker}
        </div>
      ) : (
        cityPicker
      )}
      <label>
        {copy.park}
        <input name="park" defaultValue={club?.park} required />
      </label>
      <MottoField value={club?.motto} />
      <ClubColorFields colors={colors} defaults={club ?? defaults} changeColors={changeColors} />
    </>
  );
}

function ClubColorFields({
  colors,
  defaults,
  changeColors,
}: {
  colors?: ClubColors;
  defaults: ClubColors;
  changeColors?: (colors: ClubColors) => void;
}) {
  return (
    <>
      {(['primaryColor', 'secondaryColor'] as const).map((channel) => (
        <label key={channel}>
          {channel === 'primaryColor' ? copy.primary : copy.secondary}
          <input
            name={channel}
            type="color"
            value={colors?.[channel]}
            defaultValue={colors ? undefined : defaults[channel]}
            onChange={(event) => {
              if (colors) changeColors?.({ ...colors, [channel]: event.target.value });
            }}
          />
        </label>
      ))}
    </>
  );
}
