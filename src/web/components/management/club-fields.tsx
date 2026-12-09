import { useState, type ReactNode } from 'react';
import { generateClubColors } from '#data/generation/club-colors';
import { managementCopy as copy } from '#copy/en/management';
import type { ManagedTeam, WorldCity } from '#models/management';

export function CityOptions({ cities }: { cities: readonly WorldCity[] }) {
  return (
    <>
      {cities.map(({ id, name, timeZone }) => (
        <option key={id} value={id}>
          {name} · {timeZone}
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
}: {
  club?: ManagedTeam;
  cities: readonly WorldCity[];
  city?: string;
  division?: ReactNode;
  focusName?: boolean;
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
        <CityOptions cities={cities} />
      </select>
    </label>
  );
  return (
    <>
      <label>
        {copy.name}
        <input name="name" defaultValue={club?.name} autoFocus={focusName} required />
      </label>
      <label>
        {copy.abbreviation}
        <input
          name="abbreviation"
          defaultValue={club?.abbreviation}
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
