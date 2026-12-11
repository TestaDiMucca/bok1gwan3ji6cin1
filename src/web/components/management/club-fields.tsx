import { MottoField } from './classification-fields.tsx';
import { cityCanHost, type LeagueClass } from '#models/league/classification';
import { useState, type ReactNode } from 'react';
import { generateClubColors } from '#data/generation/club-colors';
import { managementCopy as copy } from '#copy/en/management';
import type { ManagedTeam, WorldCity } from '#models/management';
import type { WorldPark } from '#models/park';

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
  parks = [],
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
  parks?: readonly WorldPark[];
  city?: string;
  division?: ReactNode;
  focusName?: boolean;
  onNameChange?: (name: string) => void;
  colors?: ClubColors;
  changeColors?: (colors: ClubColors) => void;
}) {
  const [defaults] = useState(() => generateClubColors(Math.random));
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
      <ClubLocationFields
        city={city}
        club={club}
        cities={cities}
        parks={parks}
        classification={classification}
        division={division}
      />
      <MottoField value={club?.motto} />
      <ClubColorFields colors={colors} defaults={club ?? defaults} changeColors={changeColors} />
    </>
  );
}

function ClubLocationFields({
  city,
  club,
  cities,
  parks,
  classification,
  division,
}: {
  city?: string;
  club?: ManagedTeam;
  cities: readonly WorldCity[];
  parks: readonly WorldPark[];
  classification?: LeagueClass;
  division?: ReactNode;
}) {
  const [selectedCity, setSelectedCity] = useState(city ?? club?.cityId ?? '');
  const [selectedParkId, setSelectedParkId] = useState(
    city && city !== club?.cityId ? '' : (club?.parkId ?? ''),
  );
  const cityPicker = (
    <CityPicker
      cities={cities}
      classification={classification}
      currentCity={city ?? club?.cityId}
      value={city ?? club?.cityId ?? ''}
      change={(value) => {
        setSelectedCity(value);
        setSelectedParkId('');
      }}
    />
  );
  return (
    <>
      {division ? (
        <div className="management-wide management-paired-fields">
          {division}
          {cityPicker}
        </div>
      ) : (
        cityPicker
      )}
      <ParkPicker
        parks={parks}
        cityId={selectedCity}
        value={selectedParkId}
        change={setSelectedParkId}
      />
    </>
  );
}

function CityPicker({
  cities,
  classification,
  currentCity,
  value,
  change,
}: {
  cities: readonly WorldCity[];
  classification?: LeagueClass;
  currentCity?: string;
  value: string;
  change: (value: string) => void;
}) {
  return (
    <label>
      {copy.city}
      <select
        aria-label={copy.city}
        name="cityId"
        value={value}
        onChange={(event) => change(event.currentTarget.value)}
        required
      >
        <option value="" disabled>
          {copy.city}
        </option>
        <CityOptions cities={cities} classification={classification} currentCity={currentCity} />
      </select>
    </label>
  );
}

function ParkPicker({
  parks,
  cityId,
  value,
  change,
}: {
  parks: readonly WorldPark[];
  cityId: string;
  value: string;
  change: (value: string) => void;
}) {
  const selectedPark = parks.find((park) => park.id === value && park.cityId === cityId);
  return (
    <label>
      {copy.park}
      <select name="parkId" value={value} onChange={(event) => change(event.currentTarget.value)}>
        <option value="">{copy.automaticPark}</option>
        {parks
          .filter(({ cityId: parkCityId }) => parkCityId === cityId)
          .map(({ id, name }) => (
            <option value={id} key={id}>
              {name}
            </option>
          ))}
      </select>
      <input type="hidden" name="parkRevision" value={selectedPark?.revision ?? ''} />
    </label>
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
