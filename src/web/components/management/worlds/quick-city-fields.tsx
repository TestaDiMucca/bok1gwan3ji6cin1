import { SelectField } from '#components/ui/controls';
import { cityCopy } from '#copy/en/cities';
import { worldCopy as copy } from '#copy/en/worlds';
import { cityTiers, type CityTier } from '#models/world-enrichment';

export function QuickCityFields({
  name,
  tier,
  setName,
  setTier,
  add,
  pending = false,
  action = copy.addCity,
}: {
  name: string;
  tier: CityTier;
  setName: (name: string) => void;
  setTier: (tier: CityTier) => void;
  add: () => void;
  pending?: boolean;
  action?: string;
}) {
  return (
    <>
      <label>
        {copy.cityName}
        <input
          className="ui-control"
          value={name}
          maxLength={120}
          autoFocus
          disabled={pending}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
        />
      </label>
      <SelectField
        label={copy.cityRank}
        value={tier}
        disabled={pending}
        onChange={(event) => setTier(event.target.value as CityTier)}
      >
        {cityTiers.map((value) => (
          <option key={value} value={value}>
            {cityCopy.classifications[value]}
          </option>
        ))}
      </SelectField>
      <button type="button" disabled={!name.trim() || pending} onClick={add}>
        {action}
      </button>
    </>
  );
}
