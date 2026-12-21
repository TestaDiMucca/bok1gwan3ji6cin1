import { ecosystemLabels, leagueEcosystems, type LeagueEcosystem } from '#models/league/ecosystem';
import { SelectField } from '#components/ui/controls';

export function EcosystemField({
  value,
  change,
}: {
  value?: LeagueEcosystem;
  change?: (value: LeagueEcosystem) => void;
}) {
  return (
    <SelectField
      label="Ecosystem"
      name="ecosystem"
      {...(change ? { value: value ?? 'men' } : { defaultValue: value ?? 'men' })}
      onChange={(event) => change?.(event.target.value as LeagueEcosystem)}
    >
      {leagueEcosystems.map((ecosystem) => (
        <option key={ecosystem} value={ecosystem}>
          {ecosystemLabels[ecosystem]}
        </option>
      ))}
    </SelectField>
  );
}
